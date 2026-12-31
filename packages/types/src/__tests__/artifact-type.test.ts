import { describe, expect, it } from "vitest";
import { ARTIFACT_TYPES, ArtifactTypeSchema } from "../artifact-type.js";

const DOCUMENTED_ARTIFACT_TYPES = [
  "runtime_package",
  "layout_evidence_pack",
  "scene_authority_map",
  "transform_artifact",
  "lighting_context_package",
  "photometric_capture_pack",
  "residual_radiance_asset",
  "venreplay_bundle",
  "policy_bundle",
  "witness_block",
  "proof_object",
  "truth_mode_report",
  "openusd_export",
  "khr_gltf_export",
  "c2pa_manifest",
  "dsse_attestation",
] as const;

describe("Artifact Registry type vocabulary", () => {
  it("pins the initial VAR-001 artifact families", () => {
    expect(ARTIFACT_TYPES).toEqual(DOCUMENTED_ARTIFACT_TYPES);
  });

  it("does not mix artifact families with file formats, claim states, or services", () => {
    const nonArtifactValues = [
      "ply",
      "spz",
      "gltf",
      "current",
      "verified",
      "public_marketing",
      "asset_version",
      "runtime_status",
      "neon",
      "r2",
      "railway",
    ] as const;

    for (const value of nonArtifactValues) {
      expect(ArtifactTypeSchema.safeParse(value).success).toBe(false);
    }
  });

  it("keeps export and attestation families explicit instead of generic blobs", () => {
    expect(ArtifactTypeSchema.safeParse("export").success).toBe(false);
    expect(ArtifactTypeSchema.safeParse("attestation").success).toBe(false);
  });
});
