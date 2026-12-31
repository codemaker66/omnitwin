import { countAgreementsUnsigned } from "../../../api/proposals.js";
import { useWaitingCount } from "./use-waiting-count.js";

// How many accepted proposals have an agreement that nobody has signed (T-1115):
// three presses from the first screen to the signature written down. The number
// is the Proposals desk's own ("Agreement not signed"), from the same route, so
// the two never disagree about the rule.
const read = (signal: AbortSignal): Promise<number | null> => countAgreementsUnsigned(signal);

export function useAgreementsUnsigned(venueId: string | null): number | null {
  return useWaitingCount(venueId, read);
}
