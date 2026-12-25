import { describe, expect, it } from "vitest";
import { InventoryReservationApprovalInputSchema, InventoryRemedyPrepareInputSchema,
  InventoryAssessmentQuerySchema, InventoryAssessmentItemSchema, InventoryReservationPhaseSchema,
  InventoryReservationReleaseSchema, InventoryRemedySchema, InventoryAvailabilityResultSchema,
  InventoryAvailabilitySegmentSchema } from "../inventory-reservations.js";

const id = "ABCDEFAB-1234-4123-8123-ABCDEFABCDEF";
const window = { startsAt: "2026-09-08T08:00:00Z", endsAt: "2026-09-08T20:00:00Z" };
const approval = { commandId: id, eventId: id, spaceId: id, window,
  expectedSourceDigest: "a".repeat(64), expectedAssessmentDigest: "b".repeat(64),
  occupiedWindowConfirmed: true, reason: "Confirmed setup through return" };
describe("inventory reservation approval contracts", () => {
  it("requires explicit occupied-window confirmation and canonicalizes identity", () => {
    expect(InventoryReservationApprovalInputSchema.parse(approval).eventId).toBe(id.toLowerCase());
    expect(InventoryReservationApprovalInputSchema.safeParse({ ...approval, occupiedWindowConfirmed: false }).success).toBe(false);
    expect(InventoryReservationApprovalInputSchema.safeParse({ ...approval, actorUserId: id }).success).toBe(false);
  });
  it("rejects missing reasoning, reversed windows, and oversized assessment windows", () => {
    expect(InventoryReservationApprovalInputSchema.safeParse({ ...approval, reason: " " }).success).toBe(false);
    expect(InventoryReservationApprovalInputSchema.safeParse({ ...approval, window: { ...window, endsAt: window.startsAt } }).success).toBe(false);
    expect(InventoryAssessmentQuerySchema.safeParse({ from: window.startsAt, to: "2027-09-08T20:00:00Z" }).success).toBe(false);
  });
  it("requires an idempotent positive integral internal request, without invented supply fields", () => {
    const command = { commandId: id, kind: "hire_request", assetDefinitionId: id, window, quantity: 10,
      expectedAssessmentDigest: "a".repeat(64), reason: "Shortage" };
    expect(InventoryRemedyPrepareInputSchema.parse(command).quantity).toBe(10);
    for (const quantity of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(InventoryRemedyPrepareInputSchema.safeParse({ ...command, quantity }).success).toBe(false);
    }
    expect(InventoryRemedyPrepareInputSchema.safeParse({ ...command, supplyConfirmed: true }).success).toBe(false);
  });
  it("rejects frozen evidence without lineage and repeated physical object identities", () => {
    const phase = { phaseId: id, name: "Dinner", window, mode: "frozen_layout", snapshotId: null,
      canonicalSnapshotId: null, proofDigest: null, snapshotDigest: null, objects: [] };
    expect(InventoryReservationPhaseSchema.safeParse(phase).success).toBe(false);
    expect(InventoryReservationPhaseSchema.safeParse({ ...phase, mode: "room_flip_carry" }).success).toBe(true);
    expect(InventoryReservationPhaseSchema.safeParse({ ...phase, snapshotId: id, canonicalSnapshotId: id,
      proofDigest: "a".repeat(64), snapshotDigest: "b".repeat(64), objects: [
        { objectId: id, assetDefinitionId: id }, { objectId: id.toLowerCase(), assetDefinitionId: id }] }).success).toBe(false);
  });
  it("requires at least one frozen layout while permitting verified zero placed objects", () => {
    const phase = { phaseId: id, name: "Empty layout", window, mode: "frozen_layout", snapshotId: id,
      canonicalSnapshotId: id, proofDigest: "a".repeat(64), snapshotDigest: "b".repeat(64), objects: [] };
    const release = { id, venueId: id, eventId: id, spaceId: id, revision: 1, action: "approved",
      supersedesReleaseId: null, sourceDigest: "a".repeat(64), occupiedWindow: window, occupiedWindowConfirmed: true,
      demands: [], bookings: [{ id, window, updatedAt: window.startsAt }], phases: [phase], actorUserId: id,
      recordedAt: window.startsAt, reason: "An empty room is intentional" };
    expect(InventoryReservationReleaseSchema.safeParse(release).success).toBe(true);
    expect(InventoryReservationReleaseSchema.safeParse({ ...release, phases: [{ ...phase, mode: "room_flip_carry",
      snapshotId: null, canonicalSnapshotId: null, proofDigest: null, snapshotDigest: null }] }).success).toBe(false);
    expect(InventoryReservationReleaseSchema.safeParse({ ...release, demands: [{ assetDefinitionId: id, name: "Chair", category: "chair", quantity: 1 }] }).success).toBe(false);
  });
  it("distinguishes unrecorded stock from unsupported historical stock", () => {
    const item = { assetDefinitionId: id, name: "Chair", category: "chair", stockRevision: null, availability: null, unavailableReason: null };
    expect(InventoryAssessmentItemSchema.safeParse(item).success).toBe(false);
    expect(InventoryAssessmentItemSchema.safeParse({ ...item, unavailableReason: "historical_unsupported" }).success).toBe(false);
    expect(InventoryAssessmentItemSchema.safeParse({ ...item, unavailableReason: "stock_unrecorded" }).success).toBe(true);
  });
  it("requires coherent signed shortage intervals and summary totals", () => {
    const segment = { ...window, ownedQuantity: 20, hiredQuantity: 0, totalQuantity: 20, usableQuantity: 18,
      reservedQuantity: 20, remainingQuantity: -2, shortageQuantity: 2, commitmentIds: [id], eventIds: [id] };
    const result = { venueId: id, assetDefinitionId: id, stockRevision: 1, minimumRemainingQuantity: -2,
      maximumShortageQuantity: 2, segments: [segment] };
    expect(InventoryAvailabilityResultSchema.safeParse(result).success).toBe(true);
    expect(InventoryAvailabilityResultSchema.safeParse({ ...result, maximumShortageQuantity: 0 }).success).toBe(false);
    expect(InventoryAvailabilityResultSchema.safeParse({ ...result, segments: [{ ...segment, remainingQuantity: 2 }] }).success).toBe(false);
  });
  it("cannot claim a request was approved without actor and timestamp evidence", () => {
    const request = { id, venueId: id, kind: "hire_request", assetDefinitionId: id, assetName: "Chair", quantity: 2, window,
      status: "approved", assessmentDigest: "a".repeat(64), reason: "Shortage", preparedBy: id, preparedAt: window.startsAt,
      approvedBy: null, approvedAt: null, effect: "internal_request_only", check: "current",
      evidence: { stockRevision: 1, shortageSegments: [], affectedReservations: [], missingFacts: ["Supplier unconfirmed"] } };
    expect(InventoryRemedySchema.safeParse(request).success).toBe(false);
    expect(InventoryRemedySchema.safeParse({ ...request, approvedBy: id, approvedAt: window.startsAt }).success).toBe(true);
  });
  // Administrators and managers both decide (Blake, 29 September 2026); a
  // decision from before then carries no role, as only administrators could.
  it("records the role a reservation was decided in, and reads one decided before roles were kept", () => {
    const release = { id, venueId: id, eventId: id, spaceId: id, revision: 1, action: "approved",
      supersedesReleaseId: null, sourceDigest: "a".repeat(64), occupiedWindow: window, occupiedWindowConfirmed: true,
      demands: [], bookings: [{ id, window, updatedAt: window.startsAt }], actorUserId: id,
      phases: [{ phaseId: id, name: "Empty layout", window, mode: "frozen_layout", snapshotId: id,
        canonicalSnapshotId: id, proofDigest: "a".repeat(64), snapshotDigest: "b".repeat(64), objects: [] }],
      recordedAt: window.startsAt, reason: "An empty room is intentional" };
    expect(InventoryReservationReleaseSchema.parse({ ...release, actorRole: "manager" }).actorRole).toBe("manager");
    expect(InventoryReservationReleaseSchema.parse({ ...release, actorRole: "admin" }).actorRole).toBe("admin");
    expect(InventoryReservationReleaseSchema.parse(release).actorRole).toBeUndefined();
    expect(InventoryReservationReleaseSchema.safeParse({ ...release, actorRole: "staff" }).success).toBe(false);
  });
  it("records who prepared and approved a request in which role, and no approver on a request still prepared", () => {
    const prepared = { id, venueId: id, kind: "hire_request", assetDefinitionId: id, assetName: "Chair", quantity: 2, window,
      status: "prepared", assessmentDigest: "a".repeat(64), reason: "Shortage", preparedBy: id, preparedAt: window.startsAt,
      approvedBy: null, approvedAt: null, effect: "internal_request_only", check: "current",
      evidence: { stockRevision: 1, shortageSegments: [], affectedReservations: [], missingFacts: ["Supplier unconfirmed"] } };
    expect(InventoryRemedySchema.safeParse(prepared).success).toBe(true);
    expect(InventoryRemedySchema.safeParse({ ...prepared, preparedByRole: "manager", approvedByRole: null }).success).toBe(true);
    expect(InventoryRemedySchema.safeParse({ ...prepared, preparedByRole: "manager", approvedByRole: "admin" }).success).toBe(false);
    expect(InventoryRemedySchema.safeParse({ ...prepared, preparedByRole: "hallkeeper" }).success).toBe(false);
    const approved = { ...prepared, status: "approved", approvedBy: id, approvedAt: window.startsAt };
    expect(InventoryRemedySchema.parse({ ...approved, preparedByRole: "admin", approvedByRole: "manager" })).toMatchObject({
      preparedByRole: "admin", approvedByRole: "manager" });
    expect(InventoryRemedySchema.safeParse(approved).success).toBe(true);
  });
});

// What a wrong record here would do is promise pieces the venue does not have,
// or refuse pieces it has. Each case changes one fact of a record that adds up.
describe("a record of stock that does not add up is refused", () => {
  const chair = "11111111-1111-4111-8111-111111111111";
  const table = "22222222-2222-4222-8222-222222222222";
  const other = "33333333-3333-4333-8333-333333333333";
  const piece = (n: number) => `44444444-4444-4444-8444-${String(n).padStart(12, "0")}`;
  const at = (hour: number) => `2026-09-08T${String(hour).padStart(2, "0")}:00:00Z`;

  const segment = { startsAt: at(8), endsAt: at(12), ownedQuantity: 20, hiredQuantity: 5, totalQuantity: 25, usableQuantity: 24,
    reservedQuantity: 30, remainingQuantity: -6, shortageQuantity: 6, commitmentIds: [id, other], eventIds: [id, other] };

  it.each([
    ["ends when it starts", { endsAt: at(8) }],
    ["ends before it starts", { endsAt: at(7) }],
    ["owned and hired are not the total", { ownedQuantity: 21 }],
    ["the hired pieces are left out of the total", { totalQuantity: 20, usableQuantity: 20, remainingQuantity: -10, shortageQuantity: 10 }],
    ["more can be used than there are", { usableQuantity: 26, remainingQuantity: -4, shortageQuantity: 4 }],
    ["what is left is not usable less reserved", { remainingQuantity: -5, shortageQuantity: 5 }],
    ["reserved pieces are counted as left", { remainingQuantity: 54, shortageQuantity: 0 }],
    ["the shortage is hidden", { shortageQuantity: 0 }],
    ["the pieces that are short are shown as left", { remainingQuantity: 6, shortageQuantity: 0 }],
    ["the shortage is not what is missing", { shortageQuantity: 5 }],
    ["one commitment is counted twice", { commitmentIds: [id, id] }],
    ["one event is counted twice", { eventIds: [other, other] }],
  ])("a stretch of time where %s", (_name, change) => {
    expect(InventoryAvailabilitySegmentSchema.safeParse(segment).success).toBe(true);
    expect(InventoryAvailabilitySegmentSchema.safeParse({ ...segment, ...change }).success).toBe(false);
  });

  it("takes a stretch where every piece is usable, and one where pieces are left over", () => {
    expect(InventoryAvailabilitySegmentSchema.safeParse({ ...segment, usableQuantity: 25, remainingQuantity: -5, shortageQuantity: 5 }).success).toBe(true);
    const spare = { ...segment, reservedQuantity: 10, remainingQuantity: 14, shortageQuantity: 0 };
    expect(InventoryAvailabilitySegmentSchema.safeParse(spare).success).toBe(true);
    // Pieces to spare are no shortage.
    expect(InventoryAvailabilitySegmentSchema.safeParse({ ...spare, shortageQuantity: 14 }).success).toBe(false);
  });

  const spare = { ...segment, startsAt: at(12), endsAt: at(18), reservedQuantity: 10, remainingQuantity: 14, shortageQuantity: 0 };
  const result = { venueId: id, assetDefinitionId: chair, stockRevision: 3, minimumRemainingQuantity: -6,
    maximumShortageQuantity: 6, segments: [segment, spare] };

  it.each([
    ["the best stretch is given as the least that is left", { minimumRemainingQuantity: 14 }],
    ["the best stretch is given as the most that is short", { maximumShortageQuantity: 0 }],
    ["an hour between two stretches is missing", { segments: [segment, { ...spare, startsAt: at(13) }] }],
    ["two stretches overlap", { segments: [segment, { ...spare, startsAt: at(11) }] }],
    ["the stretches are out of order", { segments: [spare, segment] }],
    ["there is no stretch at all", { segments: [] }],
  ])("an answer where %s", (_name, change) => {
    expect(InventoryAvailabilityResultSchema.safeParse(result).success).toBe(true);
    expect(InventoryAvailabilityResultSchema.safeParse({ ...result, ...change }).success).toBe(false);
  });

  const item = { assetDefinitionId: chair, name: "Chair", category: "chair", stockRevision: 3, availability: result, unavailableReason: null };

  it.each([
    ["another item's availability is shown", { assetDefinitionId: table }],
    ["the availability is of an older count", { stockRevision: 4 }],
    ["the count is missing beside an availability", { stockRevision: null }],
    ["a figure and a reason for having none are both given", { unavailableReason: "stock_unrecorded" }],
    ["stock is called unrecorded though it has a count", { availability: null, unavailableReason: "stock_unrecorded" }],
    ["the past is called unsupported for a count never made", { availability: null, unavailableReason: "historical_unsupported", stockRevision: 0 }],
  ])("an item where %s", (_name, change) => {
    expect(InventoryAssessmentItemSchema.safeParse(item).success).toBe(true);
    expect(InventoryAssessmentItemSchema.safeParse({ ...item, availability: null, unavailableReason: "historical_unsupported", stockRevision: 1 }).success).toBe(true);
    expect(InventoryAssessmentItemSchema.safeParse({ ...item, ...change }).success).toBe(false);
  });

  const frozen = { snapshotId: id, canonicalSnapshotId: id, proofDigest: "a".repeat(64), snapshotDigest: "b".repeat(64) };
  const unproved = { snapshotId: null, canonicalSnapshotId: null, proofDigest: null, snapshotDigest: null };
  const chairs = (from: number, count: number) => Array.from({ length: count }, (_, n) => ({ objectId: piece(from + n), assetDefinitionId: chair }));
  const ceremony = { phaseId: id, name: "Ceremony", window: { startsAt: at(9), endsAt: at(11) }, mode: "frozen_layout", ...frozen,
    objects: chairs(1, 3) };
  const dinner = { ...ceremony, phaseId: other, name: "Dinner", window: { startsAt: at(12), endsAt: at(18) },
    objects: [...chairs(10, 2), { objectId: piece(20), assetDefinitionId: table }] };

  it.each(["snapshotId", "canonicalSnapshotId", "proofDigest", "snapshotDigest"])("a layout's pieces without its %s", (missing) => {
    expect(InventoryReservationPhaseSchema.safeParse(ceremony).success).toBe(true);
    expect(InventoryReservationPhaseSchema.safeParse({ ...ceremony, [missing]: null }).success).toBe(false);
  });

  it("a stretch of carried equipment that lists pieces, or claims a layout, of its own", () => {
    for (const mode of ["room_flip_carry", "breakdown_carry"]) {
      const carried = { ...ceremony, mode, ...unproved, objects: [] };
      expect(InventoryReservationPhaseSchema.safeParse(carried).success).toBe(true);
      expect(InventoryReservationPhaseSchema.safeParse({ ...carried, objects: chairs(1, 1) }).success).toBe(false);
      expect(InventoryReservationPhaseSchema.safeParse({ ...carried, snapshotDigest: "b".repeat(64) }).success).toBe(false);
    }
  });

  const need = (assetDefinitionId: string, quantity: number) => ({ assetDefinitionId, name: "Piece", category: "piece", quantity });
  const booking = { id, window: { startsAt: at(8), endsAt: at(20) }, updatedAt: at(8) };
  const release = { id, venueId: id, eventId: id, spaceId: id, revision: 1, action: "approved", supersedesReleaseId: null,
    sourceDigest: "a".repeat(64), occupiedWindow: { startsAt: at(8), endsAt: at(20) }, occupiedWindowConfirmed: true,
    // The most of each piece in use at once, not the sum of the two phases.
    demands: [need(chair, 3), need(table, 1)], bookings: [booking], phases: [ceremony, dinner],
    actorUserId: id, recordedAt: at(8), reason: "Setup through return" };

  it.each([
    ["the phases' pieces are added up instead of the most at once", { demands: [need(chair, 5), need(table, 1)] }],
    ["the last phase stands for the busiest", { demands: [need(chair, 2), need(table, 1)] }],
    ["a piece in use is not asked for", { demands: [need(chair, 3)] }],
    ["a piece nobody placed is asked for", { demands: [need(chair, 3), need(table, 1), need(other, 1)] }],
    ["one piece is asked for twice", { demands: [need(chair, 3), need(chair, 3)] }],
    ["one booking is given twice", { bookings: [booking, booking] }],
    ["one phase is given twice", { phases: [ceremony, dinner, dinner] }],
    ["there is no booking", { bookings: [] }],
    ["there is no phase", { phases: [], demands: [] }],
    ["a phase starts before the pieces are held", { occupiedWindow: { startsAt: at(10), endsAt: at(20) }, bookings: [{ ...booking, window: { startsAt: at(10), endsAt: at(20) } }] }],
    ["a phase ends after the pieces are let go", { occupiedWindow: { startsAt: at(8), endsAt: at(17) }, bookings: [{ ...booking, window: { startsAt: at(8), endsAt: at(17) } }] }],
    ["the booking starts before the pieces are held", { bookings: [{ ...booking, window: { startsAt: at(7), endsAt: at(20) } }] }],
    ["the booking ends after the pieces are let go", { bookings: [{ ...booking, window: { startsAt: at(8), endsAt: at(21) } }] }],
    ["the revision is none", { revision: 0 }],
  ])("a reservation where %s", (_name, change) => {
    expect(InventoryReservationReleaseSchema.safeParse(release).success).toBe(true);
    expect(InventoryReservationReleaseSchema.safeParse({ ...release, ...change }).success).toBe(false);
  });

  it("a request approved without its time or its approver, or before it was made", () => {
    const approved = { id, venueId: id, kind: "hire_request", assetDefinitionId: chair, assetName: "Chair", quantity: 6,
      window: { startsAt: at(8), endsAt: at(12) }, status: "approved", assessmentDigest: "a".repeat(64), reason: "Six short",
      preparedBy: id, preparedAt: at(9), approvedBy: other, approvedAt: at(9), effect: "internal_request_only", check: "current",
      evidence: { stockRevision: 3, shortageSegments: [segment], affectedReservations: [], missingFacts: [] } };
    expect(InventoryRemedySchema.safeParse(approved).success).toBe(true);
    for (const change of [{ approvedBy: null }, { approvedAt: null }, { approvedAt: at(8) }, { quantity: 0 }]) {
      expect(InventoryRemedySchema.safeParse({ ...approved, ...change }).success).toBe(false);
    }
    const prepared = { ...approved, status: "prepared", approvedBy: null, approvedAt: null };
    expect(InventoryRemedySchema.safeParse(prepared).success).toBe(true);
    for (const change of [{ approvedBy: other }, { approvedAt: at(9) }]) {
      expect(InventoryRemedySchema.safeParse({ ...prepared, ...change }).success).toBe(false);
    }
  });

  it("assesses up to 31 days and not a moment longer, and never backwards", () => {
    const from = "2026-09-08T08:00:00Z";
    expect(InventoryAssessmentQuerySchema.safeParse({ from, to: "2026-10-09T08:00:00Z" }).success).toBe(true);
    for (const to of ["2026-10-09T08:00:01Z", from, "2026-09-07T08:00:00Z"]) {
      expect(InventoryAssessmentQuerySchema.safeParse({ from, to }).success).toBe(false);
    }
    const command = { commandId: id, eventId: id, spaceId: id, expectedSourceDigest: "a".repeat(64), expectedAssessmentDigest: "b".repeat(64),
      occupiedWindowConfirmed: true, reason: "Setup through return" };
    expect(InventoryReservationApprovalInputSchema.safeParse({ ...command, window: { startsAt: from, endsAt: "2026-10-09T08:00:00Z" } }).success).toBe(true);
    expect(InventoryReservationApprovalInputSchema.safeParse({ ...command, window: { startsAt: from, endsAt: "2026-10-09T08:00:01Z" } }).success).toBe(false);
  });
});
