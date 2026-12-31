import { createHash } from "node:crypto";
import type {
  ConfigurationMetadata,
  HallkeeperFloorPlan,
} from "@omnitwin/types";
import type {
  ManifestObjectV2,
} from "./manifest-generator-v2.js";
import type { RoomDimensions } from "./spatial-classifier-v2.js";

// ---------------------------------------------------------------------------
// Event Sheet Extractor — the pure function at the heart of the approval
// workflow.
//
// Input:
//   - placements:   the flat array of ManifestObjectV2 for this config
//   - metadata:     the planner's ConfigurationMetadata blob
//                   (accessibility, dietary, doorSchedule, instructions)
//   - room:         the room's width and length
//
// Output:
//   - sourceHash:            sha256 hex digest of the canonicalised
//                            input — idempotency key for snapshot
//                            creation
//
// The function is PURE — no DB, no file I/O, no network, no Date.now.
// Re-running with identical inputs always produces identical outputs.
// That determinism is what lets the snapshot service short-circuit a
// re-submit when the hash matches the latest stored snapshot.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export interface ExtractionInput {
  readonly placements: readonly ManifestObjectV2[];
  readonly metadata: ConfigurationMetadata | null;
  readonly room: RoomDimensions;
  readonly floorPlan?: HallkeeperFloorPlan | null;
}

export interface ExtractionOutput {
  readonly sourceHash: string;
}

// ---------------------------------------------------------------------------
// Source hash — the idempotency key. See plan §4.5 for rounding
// rationale.
//
//   - positions rounded to 3 decimal places (millimetre precision — the
//     editor only produces 3-decimal values; rounding to 3 is a no-op
//     for well-formed input but guards against float drift from future
//     transforms)
//   - rotations rounded to 5 decimals (0.00001 rad ≈ 0.0006° — finer
//     than any human perception; beyond this, rounding protects against
//     spurious version bumps when the editor saves a no-op rotation
//     tweak)
//   - placement notes are trimmed (surrounding whitespace edits must
//     NOT create a new snapshot)
//   - what a table is dressed with, as its line says it, only on a table
//     that has any: a layout with none keeps the hash it had before a sheet
//     said so
//   - placements sorted by id so save order doesn't matter
//   - room dimensions are part of the input — a space rename / resize
//     invalidates the snapshot
//   - full metadata (instructions, accessibility, dietary, doorSchedule)
//     is part of the hash — any human-authored edit creates a new
//     version
// ---------------------------------------------------------------------------

interface CanonicalPlacement {
  readonly id: string;
  readonly assetName: string;
  readonly assetCategory: string;
  readonly x: number;
  readonly z: number;
  readonly rotY: number;
  readonly groupId: string | null;
  readonly notes: string;
  readonly dressing?: readonly string[];
}

function canonicalisePlacements(
  placements: readonly ManifestObjectV2[],
): readonly CanonicalPlacement[] {
  return [...placements]
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((p): CanonicalPlacement => ({
      id: p.id,
      assetName: p.assetName,
      assetCategory: p.assetCategory,
      x: Number(p.positionX.toFixed(3)),
      z: Number(p.positionZ.toFixed(3)),
      rotY: Number(p.rotationY.toFixed(5)),
      groupId: p.groupId,
      notes: (p.notes ?? "").trim(),
      ...(p.dressing === null || p.dressing === undefined ? {} : { dressing: p.dressing.says.map(({ words }) => words) }),
    }));
}

function canonicalise(input: ExtractionInput): string {
  const canonical = {
    ...(input.floorPlan === null || input.floorPlan === undefined ? {} : { floorPlan: {
      ...input.floorPlan,
      objects: [...input.floorPlan.objects].sort((a, b) => a.objectId.localeCompare(b.objectId)),
    } }),
    placements: canonicalisePlacements(input.placements),
    metadata: input.metadata ?? null,
    room: {
      widthM: Number(input.room.widthM.toFixed(3)),
      lengthM: Number(input.room.lengthM.toFixed(3)),
    },
  };
  return JSON.stringify(canonical);
}

function computeSourceHash(input: ExtractionInput): string {
  return createHash("sha256").update(canonicalise(input)).digest("hex");
}

export function extractEventSheet(input: ExtractionInput): ExtractionOutput {
  const sourceHash = computeSourceHash(input);

  return {
    sourceHash,
  };
}
