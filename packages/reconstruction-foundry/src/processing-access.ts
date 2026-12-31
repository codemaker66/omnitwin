import type { FoundryIngestManifestV0 } from "@omnitwin/types";

export type ProcessingAccessBlocker =
  | "proprietary_xgrids_xbin_decoder_not_verified"
  | "source_asset_access_does_not_allow_processing";

type FoundryManifestAsset = FoundryIngestManifestV0["assets"][number];

const NON_PROCESSING_ACCESS_STATES: ReadonlySet<FoundryManifestAsset["accessState"]> = new Set([
  "metadata_only",
  "blocked_technical",
  "blocked_legal",
  "unknown",
]);

/** Why this file must not be working input for any step; null when it may be. */
export function processingAccessBlocker(
  asset: Pick<FoundryManifestAsset, "inputType" | "accessState">,
): ProcessingAccessBlocker | null {
  // No access state makes a raw XGRIDS file readable: nothing here can decode it.
  if (asset.inputType === "xgrids_xbin") {
    return "proprietary_xgrids_xbin_decoder_not_verified";
  }
  if (NON_PROCESSING_ACCESS_STATES.has(asset.accessState)) {
    return "source_asset_access_does_not_allow_processing";
  }
  return null;
}
