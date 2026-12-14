import { describe, expect, it } from "vitest";
import {
  CreateEventPhaseSchema,
  CreateEventSchema,
  CreateLayoutVariantSchema,
  DEFAULT_EVENT_PHASE_TEMPLATE,
  EVENT_PHASE_TEMPLATE_KEYS,
  EVENT_PHASE_MOVE_MAX_CHANGES,
  EVENT_PHASE_MOVE_REFUSAL_CODES,
  EVENT_STATUSES,
  EventPhaseGraphSchema,
  EventPhaseMoveRefusalSchema,
  EventPhaseMoveResultSchema,
  EventPhaseMoveSchema,
  EventSchema,
  PhaseLayoutSnapshotSchema,
  UpdateEventPhaseSchema,
  UpdateEventSchema,
  defaultEventPhaseInputs,
} from "../event-phase-graph.js";

const EVENT_ID = "00000000-0000-4000-8000-000000000001";
const VENUE_ID = "00000000-0000-4000-8000-000000000002";
const USER_ID = "00000000-0000-4000-8000-000000000003";
const PHASE_ID = "00000000-0000-4000-8000-000000000004";
const VARIANT_ID = "00000000-0000-4000-8000-000000000005";
const CONFIG_ID = "00000000-0000-4000-8000-000000000006";
const LINK_ID = "00000000-0000-4000-8000-000000000007";
const SNAPSHOT_ID = "00000000-0000-4000-8000-000000000008";
const SCENARIO_ID = "00000000-0000-4000-8000-000000000009";
const SPACE_ID = "00000000-0000-4000-8000-00000000000a";
const NOW = "2026-06-11T10:00:00.000Z";

describe("event phase graph contracts", () => {
  it("pins event statuses in build-program order", () => {
    expect(EVENT_STATUSES).toEqual([
      "draft",
      "proposed",
      "confirmed",
      "in_planning",
      "ready_for_ops",
      "executed",
      "closed",
      "cancelled",
      "lost",
    ]);
  });

  it("pins the eight template keys; the When ribbon's setup handle has none (goal 19 S6)", () => {
    // event_phases carries a CHECK constraint on template_key, so a new key is
    // a migration. The ribbon writes setup as a key-less phase named "Setup"
    // and keys doors and clear-down to arrival and breakdown.
    expect(EVENT_PHASE_TEMPLATE_KEYS).toEqual([
      "arrival",
      "ceremony",
      "room-flip",
      "dinner",
      "speeches",
      "bar-queue",
      "dancing",
      "breakdown",
    ]);
    expect(CreateEventPhaseSchema.safeParse({ templateKey: "setup", spaceId: SPACE_ID, name: "Setup", startsAt: NOW, durationMinutes: 60 }).success).toBe(false);
    expect(CreateEventPhaseSchema.safeParse({ templateKey: null, spaceId: SPACE_ID, name: "Setup", startsAt: NOW, durationMinutes: 60 }).success).toBe(true);
    expect(DEFAULT_EVENT_PHASE_TEMPLATE).toHaveLength(8);
  });

  it("creates the requested default phase template", () => {
    expect(DEFAULT_EVENT_PHASE_TEMPLATE.map((entry) => entry.label)).toEqual([
      "Arrival",
      "Ceremony",
      "Room Flip",
      "Dinner",
      "Speeches",
      "Bar Queue",
      "Dancing",
      "Breakdown",
    ]);

    const inputs = defaultEventPhaseInputs();
    expect(inputs).toHaveLength(8);
    for (const input of inputs) {
      expect(CreateEventPhaseSchema.safeParse(input).success).toBe(true);
      expect(input.opsTasksCount).toBe(0);
      expect(input.reviewGatesCount).toBe(0);
    }
  });

  it("accepts assigned, unassigned, and omitted room identity but rejects malformed UUIDs", () => {
    expect(CreateEventPhaseSchema.parse({ name: "Dinner", spaceId: SPACE_ID }).spaceId)
      .toBe(SPACE_ID);
    expect(CreateEventPhaseSchema.parse({ name: "Dinner", spaceId: null }).spaceId)
      .toBeNull();
    expect(CreateEventPhaseSchema.parse({ name: "Dinner" })).not.toHaveProperty("spaceId");
    expect(UpdateEventPhaseSchema.parse({ spaceId: SPACE_ID }).spaceId).toBe(SPACE_ID);
    expect(UpdateEventPhaseSchema.parse({ spaceId: null }).spaceId).toBeNull();
    expect(UpdateEventPhaseSchema.parse({})).not.toHaveProperty("spaceId");
    expect(UpdateEventPhaseSchema.safeParse({ spaceId: "not-a-uuid" }).success).toBe(false);
  });

  it("parses event creation with safe planning defaults", () => {
    const parsed = CreateEventSchema.parse({
      venueId: VENUE_ID,
      name: "Smith wedding",
    });
    expect(parsed.status).toBe("draft");
    expect(parsed.guestCount).toBe(0);
  });

  it("reads an event stored with no name, and never writes one (the event-name ruling)", () => {
    const stored = {
      id: EVENT_ID, venueId: VENUE_ID, createdBy: null, name: "", eventType: "wedding", status: "draft",
      startsAt: NOW, endsAt: null, guestCount: 0, clientName: null, notes: null, createdAt: NOW, updatedAt: NOW,
    };
    expect(EventSchema.parse(stored).name).toBe("");
    expect(EventSchema.parse({ ...stored, name: "   " }).name).toBe("");
    expect(EventSchema.safeParse({ ...stored, name: "x".repeat(201) }).success).toBe(false);
    // Staff give it a name; nobody gives it an empty or blank one.
    expect(CreateEventSchema.safeParse({ venueId: VENUE_ID, name: "Smith wedding" }).success).toBe(true);
    expect(UpdateEventSchema.safeParse({ name: "Smith wedding" }).success).toBe(true);
    for (const name of ["", "   "]) {
      for (const result of [CreateEventSchema.safeParse({ venueId: VENUE_ID, name }), UpdateEventSchema.safeParse({ name })]) {
        expect(result.success, JSON.stringify(name)).toBe(false);
        expect(result.error?.issues.map((issue) => issue.path.join(".")), JSON.stringify(name)).toEqual(["name"]);
      }
    }
  });

  it("keeps layout variants linked to configurations without implying approval", () => {
    const parsed = CreateLayoutVariantSchema.parse({
      configurationId: CONFIG_ID,
      name: "Dinner option A",
      guestCount: 120,
    });
    expect(parsed.status).toBe("draft");
    expect(parsed.configurationId).toBe(CONFIG_ID);
  });

  it("requires valid snapshot hashes when a phase snapshot is frozen", () => {
    expect(PhaseLayoutSnapshotSchema.safeParse({
      id: SNAPSHOT_ID,
      eventPhaseId: PHASE_ID,
      layoutVariantId: VARIANT_ID,
      configurationId: CONFIG_ID,
      snapshotHash: "f".repeat(64),
      status: "frozen",
      objectCount: 42,
      guestCount: 120,
      payload: { source: "configuration" },
      createdAt: NOW,
      frozenAt: NOW,
    }).success).toBe(true);

    expect(PhaseLayoutSnapshotSchema.safeParse({
      id: SNAPSHOT_ID,
      eventPhaseId: PHASE_ID,
      layoutVariantId: VARIANT_ID,
      configurationId: CONFIG_ID,
      snapshotHash: "not-a-hash",
      status: "frozen",
      objectCount: 42,
      guestCount: 120,
      payload: null,
      createdAt: NOW,
      frozenAt: NOW,
    }).success).toBe(false);
  });

  it("parses a phase graph with not-checked density and staff-conflict placeholders", () => {
    const parsed = EventPhaseGraphSchema.parse({
      event: {
        id: EVENT_ID,
        venueId: VENUE_ID,
        createdBy: USER_ID,
        name: "Smith wedding",
        eventType: "wedding",
        status: "in_planning",
        startsAt: NOW,
        endsAt: null,
        guestCount: 120,
        clientName: "Smith family",
        notes: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      phases: [{
        id: PHASE_ID,
        eventId: EVENT_ID,
        spaceId: SPACE_ID,
        templateKey: "dinner",
        name: "Dinner",
        sortOrder: 3,
        startsAt: null,
        durationMinutes: 90,
        guestCount: 120,
        opsTasksCount: 0,
        reviewGatesCount: 1,
        densityStatus: "not_checked",
        densityLabel: "Density not checked",
        staffConflictsStatus: "not_checked",
        staffConflictsLabel: "Staff conflicts not checked",
        notes: null,
        createdAt: NOW,
        updatedAt: NOW,
      }],
      scenarios: [{
        id: SCENARIO_ID,
        eventId: EVENT_ID,
        phaseId: PHASE_ID,
        name: "Dinner arrival placeholder",
        status: "ready_for_inputs",
        assumptions: { source: "planner" },
        seed: null,
        createdAt: NOW,
        updatedAt: NOW,
      }],
      layoutVariants: [{
        id: VARIANT_ID,
        eventId: EVENT_ID,
        configurationId: CONFIG_ID,
        name: "Dinner option A",
        status: "draft",
        guestCount: 120,
        notes: null,
        createdAt: NOW,
        updatedAt: NOW,
      }],
      configurationLinks: [{
        id: LINK_ID,
        eventId: EVENT_ID,
        configurationId: CONFIG_ID,
        layoutVariantId: VARIANT_ID,
        linkType: "variant_configuration",
        createdAt: NOW,
      }],
      phaseLayoutSnapshots: [],
    });

    expect(parsed.phases[0]?.densityLabel).toBe("Density not checked");
    expect(parsed.phases[0]?.staffConflictsLabel).toBe("Staff conflicts not checked");
  });
});

describe("a marker move saved whole (POST /events/:id/phase-moves)", () => {
  const change = (phaseId: string) => ({
    phaseId,
    before: { startsAt: null, durationMinutes: 30, spaceId: null },
    write: { startsAt: NOW, durationMinutes: 45, spaceId: SPACE_ID },
  });
  const PHASE_IDS = [PHASE_ID, EVENT_ID, VENUE_ID, USER_ID];

  it("takes the changes and the one phase to make, each change naming what the planner's copy held", () => {
    const parsed = EventPhaseMoveSchema.parse({
      changes: [change(PHASE_ID)],
      create: { templateKey: null, spaceId: SPACE_ID, name: "Setup", startsAt: NOW, durationMinutes: 60 },
    });
    expect(parsed.changes[0]?.before).toEqual({ startsAt: null, durationMinutes: 30, spaceId: null });
    expect(parsed.create).toMatchObject({ name: "Setup", opsTasksCount: 0, reviewGatesCount: 0 });
  });

  it("holds a handful of phases, never an open list, each named once, and at least one", () => {
    expect(EventPhaseMoveSchema.safeParse({ changes: PHASE_IDS.slice(0, EVENT_PHASE_MOVE_MAX_CHANGES).map(change) }).success).toBe(true);
    expect(EventPhaseMoveSchema.safeParse({ changes: PHASE_IDS.map(change) }).success).toBe(false);
    expect(EventPhaseMoveSchema.safeParse({ changes: [change(PHASE_ID), change(PHASE_ID)] }).success).toBe(false);
    expect(EventPhaseMoveSchema.safeParse({ changes: [] }).success).toBe(false);
  });

  it("refuses a change with no time to write, a key it does not know, or a before without its room", () => {
    expect(EventPhaseMoveSchema.safeParse({ changes: [{ ...change(PHASE_ID), write: { startsAt: null, durationMinutes: 0, spaceId: null } }] }).success).toBe(false);
    expect(EventPhaseMoveSchema.safeParse({ changes: [{ ...change(PHASE_ID), name: "Doors" }] }).success).toBe(false);
    expect(EventPhaseMoveSchema.safeParse({ changes: [{ ...change(PHASE_ID), before: { startsAt: null, durationMinutes: 30 } }] }).success).toBe(false);
  });

  it("refuses a key it does not know at every level: the move, a change, its before, its write and the phase to make", () => {
    const setup = { templateKey: null, spaceId: SPACE_ID, name: "Setup", startsAt: NOW, durationMinutes: 60 };
    const withExtra = {
      move: { changes: [change(PHASE_ID)], extra: true },
      change: { changes: [{ ...change(PHASE_ID), extra: true }] },
      before: { changes: [{ ...change(PHASE_ID), before: { ...change(PHASE_ID).before, extra: true } }] },
      write: { changes: [{ ...change(PHASE_ID), write: { ...change(PHASE_ID).write, extra: true } }] },
      create: { changes: [], create: { ...setup, extra: true } },
    };
    expect(Object.fromEntries(Object.entries(withExtra).map(([level, body]) => [level, EventPhaseMoveSchema.safeParse(body).success]))).toEqual({
      move: false, change: false, before: false, write: false, create: false,
    });
    expect(EventPhaseMoveSchema.safeParse({ changes: [], create: setup }).success).toBe(true);
  });

  it("refuses a number the database cannot hold and a text with a NUL in it, naming the field", () => {
    const tooMany = 3_000_000_000;
    const setup = { templateKey: null, spaceId: SPACE_ID, name: "Setup", startsAt: NOW, durationMinutes: 60 };
    const refused = (body: unknown): string[] | null => {
      const parsed = EventPhaseMoveSchema.safeParse(body);
      return parsed.success ? null : parsed.error.issues.map((issue) => issue.path.join("."));
    };
    expect(refused({ changes: [{ ...change(PHASE_ID), write: { ...change(PHASE_ID).write, durationMinutes: tooMany } }] })).toEqual(["changes.0.write.durationMinutes"]);
    expect(refused({ changes: [{ ...change(PHASE_ID), before: { ...change(PHASE_ID).before, durationMinutes: tooMany } }] })).toEqual(["changes.0.before.durationMinutes"]);
    expect(refused({ changes: [], create: { ...setup, durationMinutes: tooMany } })).toEqual(["create.durationMinutes"]);
    expect(refused({ changes: [], create: { ...setup, guestCount: tooMany } })).toEqual(["create.guestCount"]);
    expect(refused({ changes: [], create: { ...setup, opsTasksCount: tooMany } })).toEqual(["create.opsTasksCount"]);
    expect(refused({ changes: [], create: { ...setup, reviewGatesCount: tooMany } })).toEqual(["create.reviewGatesCount"]);
    expect(refused({ changes: [], create: { ...setup, name: "Set\u0000up" } })).toEqual(["create.name"]);
    expect(refused({ changes: [], create: { ...setup, notes: "Chairs\u0000out" } })).toEqual(["create.notes"]);
    // The largest the database holds is taken.
    expect(refused({ changes: [], create: { ...setup, durationMinutes: 2_147_483_647, guestCount: 2_147_483_647 } })).toBeNull();
  });

  it("answers a refusal with its own code and the event's phases as they stand", () => {
    const refusal = EventPhaseMoveRefusalSchema.parse({ error: "Changed", code: "EVENT_PHASES_CHANGED", details: { phases: [] } });
    expect(refusal.details.phases).toEqual([]);
    expect(EVENT_PHASE_MOVE_REFUSAL_CODES).toEqual(["EVENT_PHASES_CHANGED", "EVENT_PHASE_EXISTS"]);
    expect(EventPhaseMoveRefusalSchema.safeParse({ error: "Not found", code: "NOT_FOUND", details: { phases: [] } }).success).toBe(false);
    expect(EventPhaseMoveResultSchema.safeParse({ phases: [] }).success).toBe(true);
  });
});
