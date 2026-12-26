import { z } from "zod";

// How far a room's runtime package has come. Kept apart from asset-version.ts,
// which re-exports it, so that a record which only names the status does not
// bring the whole asset registry with it: an event plan does, and every staff
// desk downloaded the registry for it (T-1058).
export const RUNTIME_PACKAGE_STATUSES = ["draft", "internal_ready", "published", "archived"] as const;
export const RuntimePackageStatusSchema = z.enum(RUNTIME_PACKAGE_STATUSES);
export type RuntimePackageStatus = z.infer<typeof RuntimePackageStatusSchema>;
