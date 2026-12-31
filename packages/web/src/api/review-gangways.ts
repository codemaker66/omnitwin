import { ReviewGangwaysSchema, type DecideGangways, type ReviewGangways } from "@omnitwin/types";
import { ApiError, api } from "./client.js";

// ---------------------------------------------------------------------------
// The tight gangways of a layout's newest submitted version, and what the
// venue decides on them (T-1164).
// ---------------------------------------------------------------------------

/** Null where there is none to read: no version was submitted, or the API is from before gangways were decided. */
export async function getReviewGangways(configId: string, signal?: AbortSignal): Promise<ReviewGangways | null> {
  try {
    return await api.get(`/configurations/${configId}/review/gangways`, ReviewGangwaysSchema, signal);
  } catch (failure) {
    if (failure instanceof ApiError && failure.status === 404) return null;
    throw failure;
  }
}

/** One press, whose key makes it once however often it is sent. Answers with every gangway as it stands then. */
export async function decideGangways(configId: string, press: DecideGangways, pressKey: string, signal?: AbortSignal): Promise<ReviewGangways> {
  return api.post(`/configurations/${configId}/review/gangways`, press, undefined, ReviewGangwaysSchema, { idempotencyKey: pressKey, ...(signal === undefined ? {} : { signal }) });
}
