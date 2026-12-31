import type { SupplierPassesToSend } from "@omnitwin/types";
import { getSupplierPassesToSend } from "../../../api/supplier-coordination.js";
import { useWaitingCount } from "./use-waiting-count.js";

// How many events of the days ahead have a supplier on file due at the door who
// has no page yet, and the soonest of them: one press from the first screen to
// its passes. The API counts it for the signed-in person's venue.
const read = (signal: AbortSignal): Promise<SupplierPassesToSend | null> => getSupplierPassesToSend(signal);

export function useSupplierPassesToSend(venueId: string | null): SupplierPassesToSend | null {
  return useWaitingCount(venueId, read);
}
