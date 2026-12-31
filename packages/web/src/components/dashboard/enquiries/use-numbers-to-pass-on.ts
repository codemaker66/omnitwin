import type { NumbersToPassOn } from "@omnitwin/types";
import { getNumbersToPassOn } from "../../../api/numbers-seen.js";
import { useWaitingCount } from "./use-waiting-count.js";

// How many events of the days ahead have guest numbers that a department has
// yet to be told (T-1160), and the soonest of them: one press from the first
// screen to its numbers. The API counts it for the signed-in person's venue. A
// venue that has named no department has none.
const read = (signal: AbortSignal): Promise<NumbersToPassOn | null> => getNumbersToPassOn(signal);

export function useNumbersToPassOn(venueId: string | null): NumbersToPassOn | null {
  return useWaitingCount(venueId, read);
}
