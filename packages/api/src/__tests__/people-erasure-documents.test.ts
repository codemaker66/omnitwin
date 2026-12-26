import { describe, expect, it } from "vitest";
import {
  EventArchitectCandidateSchema, EventArchitectRequestSchema, EventArchitectRunSchema,
  EventInstructionsSchema, HallkeeperSheetV2Schema, ProposalVersionPayloadSchema, PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, SETUP_PHASES,
  EventMissionEventPayloadSchema,
  emptyDietarySummary, emptyEventInstructions, type EventInstructions, type HallkeeperSheetV2, type ProposalVersionPayload,
  runEventArchitect,
} from "@omnitwin/types";
import { planningPolicyBundle, planningTolerancePolicy } from "../services/layout-planning-policy.js";
import {
  readableComparedLayout, readableComparison, readableComparisonRequest, readableMissionEntry, readableProposalVersion, readableSheet,
  withReadableEventDetails,
} from "../services/people-erasure-documents.js";
import { deepWithoutNames, namesToErase, withoutNames } from "../services/people-erasure-text.js";

// ---------------------------------------------------------------------------
// A document an erasure has reworded can still be read by the page that reads
// it (T-993). "Erased" is a character longer than "Li Na": a text that was at
// its field's length comes out over it, and one such text made the whole
// document unreadable. Each text here is written at the very length its schema
// allows, with her name in it.
// ---------------------------------------------------------------------------

const NAME = "Li Na";
const names = namesToErase([NAME]);
/** A text of exactly this many characters that begins with her name. */
const filled = (length: number): string => `${NAME} ${"x".repeat(length - NAME.length - 1)}`;
/** What is left of it: reworded, and cut to the length it had. */
const cut = (length: number): string => (withoutNames(filled(length), names) ?? "").slice(0, length);
/** One that its reader could not read before is given back as it was reworded, the very same: nothing in it is cut. */
function leavesTheUnread(readable: (before: object, after: object) => object, document: object): void {
  const older = { ...document, later: `${NAME} said so` };
  const reworded = deepWithoutNames(older, names);
  expect(readable(older, reworded)).toBe(reworded);
  expect(reworded.later).toBe("Erased said so");
}

const DETAILS: EventInstructions = EventInstructionsSchema.parse({
  ...emptyEventInstructions(),
  specialInstructions: filled(4000),
  dayOfContact: { name: "Anna Reid", role: filled(120), phone: "0141 496 0000", email: "anna@example.test" },
  phaseDeadlines: [{ phase: SETUP_PHASES[0], deadline: "2027-01-01T10:00:00.000Z", reason: filled(200) }],
  accessNotes: filled(1500),
  dietary: { ...emptyDietarySummary(), vegetarian: 4, otherAllergies: "One guest, shellfish, severe." },
});
const DETAILS_AFTER: EventInstructions = {
  ...DETAILS, specialInstructions: cut(4000), accessNotes: cut(1500),
  dayOfContact: { name: "Anna Reid", role: cut(120), phone: "0141 496 0000", email: "anna@example.test" },
  phaseDeadlines: DETAILS.phaseDeadlines.map((one) => ({ ...one, reason: cut(200) })),
};

const SHEET: HallkeeperSheetV2 = HallkeeperSheetV2Schema.parse({
  config: { id: "11111111-1111-4111-8111-111111111111", name: `Dinner for ${NAME}`, guestCount: 40, layoutStyle: "dinner-rounds" },
  venue: { name: "TEST ONLY hall", address: "TEST ONLY street" }, space: { name: "TEST ONLY room", widthM: 10, lengthM: 21, heightM: 8 },
  timing: null, instructions: DETAILS,
  phases: [{ phase: SETUP_PHASES[0], zones: [{ zone: "Centre", rows: [{
    key: "table|centre|round|0", name: filled(200), category: "table", qty: 1, afterDepth: 0, isAccessory: false, notes: `${filled(500)} · ${filled(500)}`, positions: [], labels: [filled(80), "Table 9"],
  }] }] }],
  totals: { entries: [], totalRows: 1, totalItems: 1 }, diagramUrl: null, webViewUrl: "https://example.test/hallkeeper", generatedAt: "2026-12-01T10:00:00.000Z",
  floorPlan: { coordinateSpace: "real_m_v1", outline: [{ x: 0, z: 0 }, { x: 10, z: 0 }, { x: 10, z: 21 }], objects: [{
    objectId: "22222222-2222-4222-8222-222222222222", assetDefinitionId: "33333333-3333-4333-8333-333333333333", name: "Round", category: "table",
    x: 1, z: 1, rotationY: 0, scale: 1, widthM: 1.8, depthM: 1.8, collisionType: "cylinder", label: filled(80), note: filled(500),
  }] },
  approval: { version: 1, approvedAt: "2026-12-01T10:00:00.000Z", approverName: "TEST ONLY approver" },
});

const PROPOSAL: ProposalVersionPayload = ProposalVersionPayloadSchema.parse({
  schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, title: filled(200), clientMessage: `For ${NAME}`, configurationId: null, layoutRevision: null, capacityNote: null,
  roomSummary: filled(1000), layoutSummary: filled(1000), packageSummary: [filled(300), "Coffee"],
  quote: { quoteId: null, currency: "GBP", subtotalMinor: 100, totalMinor: 100, lineItems: [{ description: `Dinner for ${NAME}`, quantity: 1, unitAmountMinor: 100, lineTotalMinor: 100 }] },
  facts: { eventDate: "2027-06-05", guestCount: 40, occasion: filled(200), roomName: "TEST ONLY room", roomSlug: "room" },
});

describe("Event details an erasure has reworded", () => {
  it("can still be opened, each text at its length, and everything else in them as it was", () => {
    const before = { instructions: DETAILS, eventKind: "wedding" };
    const reworded = deepWithoutNames(before, names);
    // The fault this is about: the plain rewording cannot be read as Event details at all.
    expect(EventInstructionsSchema.safeParse(reworded.instructions).success).toBe(false);
    expect(withReadableEventDetails(before, reworded)).toEqual({ instructions: DETAILS_AFTER, eventKind: "wedding" });
    expect(EventInstructionsSchema.parse(DETAILS_AFTER)).toEqual(DETAILS_AFTER);
    expect(DETAILS_AFTER.dietary?.otherAllergies).toBe("One guest, shellfish, severe.");
  });

  it("leave a contact's address blank when it is no longer one, and keep the contact", () => {
    const before = { instructions: { ...DETAILS, specialInstructions: "Doors at six." } };
    const after = { instructions: { ...before.instructions, dayOfContact: { ...DETAILS.dayOfContact, role: "Planner", email: "anna.Erased" }, accessNotes: "", phaseDeadlines: [] } };
    expect(EventInstructionsSchema.safeParse(after.instructions).success).toBe(false);
    expect(withReadableEventDetails(before, after as typeof before).instructions.dayOfContact).toEqual({ ...DETAILS.dayOfContact, role: "Planner", email: "" });
  });

  it("are the very same document when nothing in them outgrew its field, or when there are none", () => {
    const short = { instructions: { ...emptyEventInstructions(), specialInstructions: `${NAME} arrives at six.` } };
    const reworded = deepWithoutNames(short, names);
    expect(withReadableEventDetails(short, reworded)).toBe(reworded);
    const bare = { eventKind: "wedding" };
    expect(withReadableEventDetails(bare, bare)).toBe(bare);
    expect(withReadableEventDetails(null, null)).toBeNull();
  });

  it("that could not be read before are reworded and otherwise left as they are", () => {
    const damaged = { instructions: { specialInstructions: filled(4001), later: { note: `${NAME} said so` } } };
    const reworded = deepWithoutNames(damaged, names);
    expect(withReadableEventDetails(damaged, reworded)).toBe(reworded);
    expect(reworded.instructions.specialInstructions).toHaveLength(4002);
    expect(reworded.instructions.later.note).toBe("Erased said so");
  });

  it("lose one character for the one they gained, an emoji counted as one and never halved", () => {
    for (const rest of [`${"x".repeat(1493)}🎂`, "🎂".repeat(1494)]) {
      const before = { instructions: EventInstructionsSchema.parse({ ...emptyEventInstructions(), accessNotes: `${NAME} ${rest}` }) };
      expect(Array.from(before.instructions.accessNotes)).toHaveLength(1500);
      const after = withReadableEventDetails(before, deepWithoutNames(before, names));
      expect(after.instructions.accessNotes).toBe(`Erased ${Array.from(rest).slice(0, -1).join("")}`);
      expect(EventInstructionsSchema.parse(after.instructions)).toEqual(after.instructions);
    }
  });
});

describe("a sheet an erasure has reworded", () => {
  it("can still be opened by the hallkeeper: every text at its length, a row's gathered notes whole", () => {
    const reworded = deepWithoutNames(SHEET, names);
    expect(HallkeeperSheetV2Schema.safeParse(reworded).success).toBe(false);
    const after = readableSheet(SHEET, reworded);
    expect(HallkeeperSheetV2Schema.parse(after)).toEqual(after);
    expect(after.config.name).toBe("Dinner for Erased");
    expect(after.instructions).toEqual(DETAILS_AFTER);
    const row = after.phases[0]?.zones[0]?.rows[0];
    expect(row).toMatchObject({ name: cut(200), labels: [cut(80), "Table 9"], notes: withoutNames(`${filled(500)} · ${filled(500)}`, names) });
    expect(after.floorPlan?.objects[0]).toMatchObject({ label: cut(80), note: cut(500) });
    expect(after.approval).toEqual(SHEET.approval);
  });

  it("frozen before it was approved is put right too, and is given no stamp", () => {
    const { approval: _stamp, ...unapproved } = SHEET;
    const after = readableSheet(unapproved, deepWithoutNames(unapproved, names));
    expect("approval" in after).toBe(false);
    expect(HallkeeperSheetV2Schema.safeParse({ ...after, approval: null }).success).toBe(true);
  });
});

describe("a proposal version an erasure has reworded", () => {
  it("can still be shown: every text at its length", () => {
    const reworded = deepWithoutNames(PROPOSAL, names);
    expect(ProposalVersionPayloadSchema.safeParse(reworded).success).toBe(false);
    const after = readableProposalVersion(PROPOSAL, reworded);
    expect(ProposalVersionPayloadSchema.parse(after)).toEqual({
      ...PROPOSAL, title: cut(200), clientMessage: "For Erased", roomSummary: cut(1000), layoutSummary: cut(1000), packageSummary: [cut(300), "Coffee"],
      quote: { ...PROPOSAL.quote, lineItems: [{ description: "Dinner for Erased", quantity: 1, unitAmountMinor: 100, lineTotalMinor: 100 }] },
      facts: { ...PROPOSAL.facts, occasion: cut(200) },
    });
  });
});

describe("an entry of a mission's timeline an erasure has reworded", () => {
  it("can still be read, every text at its length, and one that did not read before is otherwise left as it was", () => {
    const at = "2027-06-05T18:00:00.000Z";
    const entry = EventMissionEventPayloadSchema.parse({ kind: "incident_created", incident: {
      id: "11111111-1111-4111-8111-111111111111", missionId: "22222222-2222-4222-8222-222222222222", eventId: "33333333-3333-4333-8333-333333333333",
      phaseId: null, missionTaskId: null, title: filled(180), detail: filled(4000), status: "open", severity: "urgent", spatialAnchor: null, assignedTo: null,
      reportedBy: null, revision: 1, resolvedAt: null, createdAt: at, updatedAt: at,
    } });
    if (entry.kind !== "incident_created") throw new Error("Another kind of entry");
    const reworded = deepWithoutNames(entry, names);
    expect(EventMissionEventPayloadSchema.safeParse(reworded).success).toBe(false);
    expect(EventMissionEventPayloadSchema.parse(readableMissionEntry(entry, reworded)))
      .toEqual({ ...entry, incident: { ...entry.incident, title: cut(180), detail: cut(4000) } });
    leavesTheUnread(readableMissionEntry, entry);
  });
});

describe("a comparison of the Event Architect an erasure has reworded", () => {
  const request = EventArchitectRequestSchema.parse({
    configurationId: "11111111-1111-4111-8111-111111111111", createdBy: null,
    configurationUpdatedAt: "2027-01-05T10:00:00.000Z", snapshotCreatedAt: "2027-01-05T10:00:00.000Z",
    brief: { eventName: filled(200), eventType: filled(120), guestCount: 20, layoutStyle: "dinner-rounds", budgetLimitMinor: null, preferredDate: "2027-06-05",
      startTime: null, endTime: null, serviceModel: "none", accessibilityRequirements: [], planningPrompt: filled(2000) },
    room: { venueId: "22222222-2222-4222-8222-222222222222", venueSlug: "test-only-hall", spaceId: "33333333-3333-4333-8333-333333333333", spaceSlug: "room",
      spaceName: "TEST ONLY room", floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }], floorPlanOutlineDigest: null,
      spaceDimensions: { width: 20, length: 10, height: 6 }, roomGeometrySource: "space_floor_plan_outline", runtimeVenueManifestDigest: null, runtimePackageId: null },
    policyBundle: planningPolicyBundle(), tolerancePolicy: planningTolerancePolicy(),
    validatorPolicy: { minPrimaryFurnitureClearanceM: 1.2, clearanceWarningMarginM: 0.2 }, pricingCatalogue: null,
  });
  // The longest name whose three layouts are named within their field.
  const run = EventArchitectRunSchema.parse(runEventArchitect({ ...request, brief: { ...request.brief, eventName: filled(183) } }));
  const layoutAfter = (layout: (typeof run.candidates)[number]): typeof layout => ({ ...layout, snapshot: { ...layout.snapshot,
    layoutName: (withoutNames(layout.snapshot.layoutName, names) ?? "").slice(0, 200), eventMetadata: { ...layout.snapshot.eventMetadata, eventType: cut(120) } } });

  it("keeps a brief that can be read, every text at its length, and one that did not read before is otherwise left as it was", () => {
    const reworded = deepWithoutNames(request, names);
    expect(EventArchitectRequestSchema.safeParse(reworded).success).toBe(false);
    expect(EventArchitectRequestSchema.parse(readableComparisonRequest(request, reworded)))
      .toEqual({ ...request, brief: { ...request.brief, eventName: cut(200), eventType: cut(120), planningPrompt: cut(2000) } });
    leavesTheUnread(readableComparisonRequest, request);
  });

  it("can still be opened with its three layouts, and one that did not read before is otherwise left as it was", () => {
    const reworded = deepWithoutNames(run, names);
    expect(EventArchitectRunSchema.safeParse(reworded).success).toBe(false);
    expect(EventArchitectRunSchema.parse(readableComparison(run, reworded))).toEqual({ ...run, candidates: run.candidates.map(layoutAfter) });
    leavesTheUnread(readableComparison, run);
  });

  it("keeps each layout's own row one that can be read, and one that did not read before is otherwise left as it was", () => {
    for (const layout of run.candidates) {
      const reworded = deepWithoutNames(layout, names);
      expect(EventArchitectCandidateSchema.safeParse(reworded).success).toBe(false);
      expect(EventArchitectCandidateSchema.parse(readableComparedLayout(layout, reworded))).toEqual(layoutAfter(layout));
      leavesTheUnread(readableComparedLayout, layout);
    }
  });
});
