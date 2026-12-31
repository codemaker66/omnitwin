import { countDepositsToCome } from "../../../api/proposals.js";
import { useWaitingCount } from "./use-waiting-count.js";

// How many accepted proposals have no whole deposit on record (T-943): three
// presses from the first screen to the payment written down. The number is the
// Proposals desk's own ("Deposit not on record"), from the same route, so the
// two never disagree about the rule.
const read = (signal: AbortSignal): Promise<number | null> => countDepositsToCome(signal);

export function useDepositsToCome(venueId: string | null): number | null {
  return useWaitingCount(venueId, read);
}
