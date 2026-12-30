import { describe, it, expect } from "vitest";
import {
  extractEventSheet,
  type ExtractionInput,
} from "../../services/event-sheet-extractor.js";
import type { ManifestObjectV2 } from "../../services/manifest-generator-v2.js";
import type { RoomDimensions } from "../../services/spatial-classifier-v2.js";
import type {
  AccessibilityRequirements,
  ConfigurationMetadata,
  EventInstructions,
} from "@omnitwin/types";
import { ACCESSORY_RULES, ConfigurationMetadataSchema, dressingWords, pieceDressing } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// Shared fixtures — Trades Hall Grand Hall dimensions + synthetic UUIDs
// ---------------------------------------------------------------------------

const ROOM: RoomDimensions = { widthM: 21, lengthM: 10.5 };

const UUID_A = "11111111-1111-4111-8111-111111111111";
const UUID_B = "22222222-2222-4222-8222-222222222222";
const UUID_C = "33333333-3333-4333-8333-333333333333";
const UUID_D = "44444444-4444-4444-8444-444444444444";

function makePlacement(
  id: string,
  assetName: string,
  assetCategory: string,
  x: number,
  z: number,
  overrides: Partial<ManifestObjectV2> = {},
): ManifestObjectV2 {
  return {
    id,
    assetName,
    assetCategory,
    positionX: x,
    positionY: 0,
    positionZ: z,
    rotationY: 0,
    chairCount: 0,
    groupId: null,
    notes: null,
    ...overrides,
  };
}

function baseInput(overrides: Partial<ExtractionInput> = {}): ExtractionInput {
  return {
    placements: [],
    metadata: null,
    room: ROOM,
    ...overrides,
  };
}

function fullAccessibility(overrides: Partial<AccessibilityRequirements> = {}): AccessibilityRequirements {
  return {
    hearingLoopRequired: false,
    hearingLoopZone: null,
    wheelchairSpaces: 0,
    stepFreeRouteRequired: false,
    signLanguageInterpreter: false,
    largePrintProgrammes: 0,
    notes: "",
    ...overrides,
  };
}

function metadataWith(instructions: Partial<EventInstructions>): ConfigurationMetadata {
  const base: EventInstructions = {
    specialInstructions: "",
    dayOfContact: null,
    phaseDeadlines: [],
    accessNotes: "",
    accessibility: null,
    dietary: null,
    doorSchedule: null,
  };
  return { instructions: { ...base, ...instructions } };
}

// ---------------------------------------------------------------------------
// Output shape smoke test
// ---------------------------------------------------------------------------

describe("extractEventSheet — output shape", () => {
  it("produces a 64-char hex sourceHash even on empty input", () => {
    const out = extractEventSheet(baseInput());
    expect(out.sourceHash).toMatch(/^[0-9a-f]{64}$/);
  });
});

// ---------------------------------------------------------------------------
// sourceHash — determinism and sensitivity
// ---------------------------------------------------------------------------

describe("extractEventSheet — sourceHash determinism", () => {
  it("is order-independent — shuffling placements preserves the hash", () => {
    const ordered = baseInput({
      placements: [
        makePlacement(UUID_A, "Laser Projector", "av", 0, 0),
        makePlacement(UUID_B, "Lectern", "lectern", 2, 1),
        makePlacement(UUID_C, "6ft Round Table", "table", -3, 2),
      ],
    });
    const shuffled = baseInput({
      placements: [
        makePlacement(UUID_C, "6ft Round Table", "table", -3, 2),
        makePlacement(UUID_A, "Laser Projector", "av", 0, 0),
        makePlacement(UUID_B, "Lectern", "lectern", 2, 1),
      ],
    });
    expect(extractEventSheet(ordered).sourceHash).toBe(
      extractEventSheet(shuffled).sourceHash,
    );
  });

  it("rounds positions to 3 decimals — sub-millimetre edits don't change the hash", () => {
    const a = baseInput({
      placements: [makePlacement(UUID_A, "Laser Projector", "av", 1.0000001, 2)],
    });
    const b = baseInput({
      placements: [makePlacement(UUID_A, "Laser Projector", "av", 1.0000002, 2)],
    });
    expect(extractEventSheet(a).sourceHash).toBe(extractEventSheet(b).sourceHash);
  });

  it("rounds rotations to 5 decimals — sub-microradian edits don't change the hash", () => {
    const a = baseInput({
      placements: [makePlacement(UUID_A, "Lectern", "lectern", 0, 0, { rotationY: 0.000001 })],
    });
    const b = baseInput({
      placements: [makePlacement(UUID_A, "Lectern", "lectern", 0, 0, { rotationY: 0.000002 })],
    });
    expect(extractEventSheet(a).sourceHash).toBe(extractEventSheet(b).sourceHash);
  });

  it("trims placement notes — whitespace-only edits don't change the hash", () => {
    const a = baseInput({
      placements: [makePlacement(UUID_A, "Lectern", "lectern", 0, 0, { notes: "VIP" })],
    });
    const b = baseInput({
      placements: [makePlacement(UUID_A, "Lectern", "lectern", 0, 0, { notes: "  VIP  " })],
    });
    expect(extractEventSheet(a).sourceHash).toBe(extractEventSheet(b).sourceHash);
  });
});

describe("extractEventSheet — sourceHash sensitivity", () => {
  it("changes when a placement is added", () => {
    const one = baseInput({
      placements: [makePlacement(UUID_A, "Lectern", "lectern", 0, 0)],
    });
    const two = baseInput({
      placements: [
        makePlacement(UUID_A, "Lectern", "lectern", 0, 0),
        makePlacement(UUID_B, "Laser Projector", "av", 1, 1),
      ],
    });
    expect(extractEventSheet(one).sourceHash).not.toBe(extractEventSheet(two).sourceHash);
  });

  it("changes when a placement moves > 1mm", () => {
    const a = baseInput({
      placements: [makePlacement(UUID_A, "Laser Projector", "av", 1.000, 0)],
    });
    const b = baseInput({
      placements: [makePlacement(UUID_A, "Laser Projector", "av", 1.002, 0)],
    });
    expect(extractEventSheet(a).sourceHash).not.toBe(extractEventSheet(b).sourceHash);
  });

  it("changes when a placement rotates > 0.00001 rad", () => {
    const a = baseInput({
      placements: [makePlacement(UUID_A, "Lectern", "lectern", 0, 0, { rotationY: 0.0001 })],
    });
    const b = baseInput({
      placements: [makePlacement(UUID_A, "Lectern", "lectern", 0, 0, { rotationY: 0.0002 })],
    });
    expect(extractEventSheet(a).sourceHash).not.toBe(extractEventSheet(b).sourceHash);
  });

  it("changes when placement notes differ", () => {
    const a = baseInput({
      placements: [makePlacement(UUID_A, "Lectern", "lectern", 0, 0, { notes: "VIP" })],
    });
    const b = baseInput({
      placements: [makePlacement(UUID_A, "Lectern", "lectern", 0, 0, { notes: "Press" })],
    });
    expect(extractEventSheet(a).sourceHash).not.toBe(extractEventSheet(b).sourceHash);
  });

  it("changes when metadata.instructions.accessibility flags flip", () => {
    const a = baseInput({ metadata: null });
    const b = baseInput({
      metadata: metadataWith({
        accessibility: fullAccessibility({ hearingLoopRequired: true, hearingLoopZone: "Centre" }),
      }),
    });
    expect(extractEventSheet(a).sourceHash).not.toBe(extractEventSheet(b).sourceHash);
  });

  it("changes when room dimensions differ", () => {
    const small = baseInput({ room: { widthM: 10, lengthM: 10 } });
    const big = baseInput({ room: { widthM: 21, lengthM: 10.5 } });
    expect(extractEventSheet(small).sourceHash).not.toBe(extractEventSheet(big).sourceHash);
  });

  it("changes when Martyn's Law entries are added (T-648)", () => {
    const parse = (raw: unknown): ConfigurationMetadata => ConfigurationMetadataSchema.parse(raw);
    const without = baseInput({ metadata: parse({ instructions: { specialInstructions: "Fire exits must remain clear." } }) });
    const withEntry = baseInput({ metadata: parse({ instructions: {
      specialInstructions: "Fire exits must remain clear.",
      protectedPremises: { procedures: { evacuation: { briefed: true } } },
    } }) });
    expect(extractEventSheet(without).sourceHash).not.toBe(extractEventSheet(withEntry).sourceHash);
  });
});

// ---------------------------------------------------------------------------
// T-648 — adding the optional protectedPremises key must not move the hash
// of any configuration whose operator never entered it. sheet-snapshot.ts
// parses stored metadata through ConfigurationMetadataSchema before hashing,
// so the parse must not add the key. The hashes below are sha256 of the
// canonical JSON the extractor produced BEFORE the field existed, computed
// independently from that documented form:
//   {"placements":[],"metadata":{"instructions":{"specialInstructions":"Fire exits must remain clear.",
//    "dayOfContact":null,"phaseDeadlines":[],"accessNotes":"","accessibility":null,"dietary":null,
//    "doorSchedule":null}},"room":{"widthM":21,"lengthM":10.5}}
// A drift here means every approved layout would re-version on re-submit.
// ---------------------------------------------------------------------------

describe("extractEventSheet — sourceHash is unchanged for configurations without Martyn's Law entries (T-648)", () => {
  const PRE_T648_INSTRUCTIONS_HASH = "53b407cb9beec1d8dce2e96215041bbe7ffd6b7a0271a50c7d8a82b43271da21";
  const PRE_T648_NULL_METADATA_HASH = "565bec11ab11160c056fb9951cbbf9684eaeb176ae8ef074a42dc8e83212183e";

  it("hashes stored instructions without the key exactly as before", () => {
    const stored = { instructions: { specialInstructions: "Fire exits must remain clear." } };
    const metadata = ConfigurationMetadataSchema.parse(stored);
    expect(extractEventSheet(baseInput({ metadata })).sourceHash).toBe(PRE_T648_INSTRUCTIONS_HASH);
  });

  it("hashes null metadata exactly as before", () => {
    expect(extractEventSheet(baseInput({ metadata: null })).sourceHash).toBe(PRE_T648_NULL_METADATA_HASH);
  });
});

// ---------------------------------------------------------------------------
// T-1045 — a piece may say which catalogue entry it is, so that its dressing
// is looked up by it. That id is no part of the fingerprint. The hash below
// was recorded from the extractor BEFORE the field existed, and is the sha256
// of the canonical JSON of the two pieces without ids:
//   {"placements":[{"id":"1111…","assetName":"6ft Round Table","assetCategory":"table","x":-4,"z":1.5,
//    "rotY":0,"groupId":"table-1","notes":"VIP table"},{"id":"2222…","assetName":"Banquet Chair",
//    "assetCategory":"chair","x":-4,"z":2.4,"rotY":3.14159,"groupId":"table-1","notes":""}],
//    "metadata":null,"room":{"widthM":21,"lengthM":10.5}}
// A drift here means every approved sheet would read as changed.
// ---------------------------------------------------------------------------

describe("extractEventSheet — sourceHash is unchanged when pieces say which catalogue entry they are (T-1045)", () => {
  const PRE_T1041_TWO_PIECES_HASH = "205058f2231b162c0a643744ab6804a88033e37b8007d3a3e68a12933c256c29";

  it("keeps an approved sheet's fingerprint when its pieces say which catalogue entry they are", () => {
    const pieces = [
      makePlacement(UUID_A, "6ft Round Table", "table", -4, 1.5, { groupId: "table-1", notes: "VIP table" }),
      makePlacement(UUID_B, "Banquet Chair", "chair", -4, 2.4, { groupId: "table-1", rotationY: 3.14159 }),
    ];
    expect(extractEventSheet(baseInput({ placements: pieces })).sourceHash).toBe(PRE_T1041_TWO_PIECES_HASH);

    const saying = pieces.map((piece, index) => ({ ...piece, assetDefinitionId: index === 0 ? UUID_C : UUID_D }));
    expect(extractEventSheet(baseInput({ placements: saying })).sourceHash).toBe(PRE_T1041_TWO_PIECES_HASH);
  });

  it("keeps it for a layout with nothing on its tables, and gives another to one whose tables are dressed", () => {
    const [round, chair] = [makePlacement(UUID_A, "6ft Round Table", "table", -4, 1.5, { groupId: "table-1", notes: "VIP table" }),
      makePlacement(UUID_B, "Banquet Chair", "chair", -4, 2.4, { groupId: "table-1", rotationY: 3.14159 })];
    const hashOf = (details: object): string =>
      extractEventSheet(baseInput({ placements: [{ ...round, dressing: pieceDressing(round, details) }, { ...chair, dressing: pieceDressing(chair, details) }] })).sourceHash;
    // What the planner saves for a table that nobody has dressed.
    expect(hashOf({ clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null })).toBe(PRE_T1041_TWO_PIECES_HASH);
    const choices = [{ clothed: true, clothStyle: "white" }, { clothed: true, clothStyle: "black" }, { tableSetting: "dinner" }, { chairStyle: "Victoria" }, { centerpiece: "Roses" }, { centerpiece: "Ivy" }];
    const hashes = choices.map(hashOf);
    expect(new Set([PRE_T1041_TWO_PIECES_HASH, ...hashes]).size).toBe(choices.length + 1);
    // Sent again with nothing changed, blanks aside, it is the same plan.
    expect(hashOf({ centerpiece: "  Roses " })).toBe(hashes[4]);
  });
});

describe("extractEventSheet: the cloth its tables take", () => {
  it("is a white one where white was chosen, and not the rule's black one", () => {
    const rules: AccessoryMap = new Map(Object.entries(ACCESSORY_RULES));
    const round = (id: string, details: object): ManifestObjectV2 => {
      const piece = makePlacement(id, "6ft Round Table", "table", 0, 0);
      return { ...piece, dressing: pieceDressing(piece, details) };
    };
    const { manifest } = extractEventSheet(baseInput({ accessoryMap: rules, placements: [round(UUID_A, { clothed: true, clothStyle: "white" }), round(UUID_B, {})] }));
    expect(manifest.totals.entries).toEqual([
      { name: "6ft Round Table", category: "table", qty: 2 }, { name: "Black Round Table Linen", category: "decor", qty: 1 }, { name: "White linen (6ft Round Table)", category: "decor", qty: 1 },
    ].sort((a, b) => a.name.localeCompare(b.name)));
    expect(manifest.phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows.flatMap((row) => dressingWords([row]))))).toEqual(["White linen (1 of 2 tables)"]);
  });
});
