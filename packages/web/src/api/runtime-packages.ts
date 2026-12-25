import {
  RuntimePackageSchema,
  type LatestRuntimePackageQuery,
  type RuntimePackage,
} from "@omnitwin/types";
import { api } from "./client.js";

// ---------------------------------------------------------------------------
// Runtime package client
//
// Read by a signed-in Venviewer administrator; anybody else is refused. Returns
// null when no usable package exists for the room, or when the API has no
// resolved asset URL because object storage is not configured. The caller
// decides whether to mount native splats or show fallback.
// ---------------------------------------------------------------------------

export async function getLatestRuntimePackage(query: LatestRuntimePackageQuery): Promise<RuntimePackage | null> {
  const params = new URLSearchParams({
    venue: query.venue,
    room: query.room,
  });
  return api.get(`/assets/runtime-packages/latest?${params.toString()}`, RuntimePackageSchema.nullable());
}
