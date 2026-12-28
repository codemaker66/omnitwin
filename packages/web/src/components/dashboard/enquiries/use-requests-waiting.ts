import type { RequestsWaiting } from "@omnitwin/types";
import { readRequestsWaiting } from "../../../api/requests.js";
import { useWaitingCount } from "./use-waiting-count.js";

// How many requests wait for somebody to answer them (T-1117), and what a
// client wrote that nobody has opened: one press from the first screen to the
// request itself. The number is the Day Board's own rule (isWaitingFor),
// counted by the API for the signed-in person's venue.
const read = (signal: AbortSignal): Promise<RequestsWaiting | null> => readRequestsWaiting(signal);

export function useRequestsWaiting(venueId: string | null): RequestsWaiting | null {
  return useWaitingCount(venueId, read);
}
