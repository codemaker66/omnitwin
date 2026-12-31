import { useCallback, useState } from "react";
import type { GangwaysPlan } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { getGangwaysPlan, noSuchAddress } from "../../../api/gangways-on-the-floor.js";
import { useWatchedRead } from "../../../components/dashboard/enquiries/use-watched-read.js";
import { whyNotRead } from "./gangways-on-the-floor-words.js";

// ---------------------------------------------------------------------------
// The layout that a tight gangway is decided on, with its plan. It is read as
// the page opens, when it is looked at again, when the connection is back, and
// whenever the gangways say that it has moved. A read that fails takes nothing
// away; one that is refused does, since what stood there is no longer theirs.
// ---------------------------------------------------------------------------

export type GangwaysPlanAnswer =
  | { readonly kind: "plan"; readonly plan: GangwaysPlan }
  /** Not theirs to decide, or not any more. */
  | { readonly kind: "refused" }
  | { readonly kind: "gone" }
  /** The server is from before this page. */
  | { readonly kind: "not here yet" };

export interface GangwaysPlanRead {
  /** What is known; null until the first answer. */
  readonly answer: GangwaysPlanAnswer | null;
  readonly reading: boolean;
  /** Why the last read came to nothing; null where it landed. */
  readonly trouble: string | null;
  readonly again: () => void;
}

const settled = (): boolean => false;

export function useGangwaysPlan(configId: string): GangwaysPlanRead {
  const [trouble, setTrouble] = useState<string | null>(null);
  const read = useCallback(async (signal: AbortSignal): Promise<GangwaysPlanAnswer> => {
    try {
      const plan = await getGangwaysPlan(configId, signal);
      if (!signal.aborted) setTrouble(null);
      return { kind: "plan", plan };
    } catch (failure) {
      const refusal = failure instanceof ApiError ? failure.status : 0;
      // An address that no layout can have is answered 400.
      if (refusal === 400 || refusal === 403 || refusal === 404) {
        if (!signal.aborted) setTrouble(null);
        return { kind: refusal === 403 ? "refused" : noSuchAddress(failure) ? "not here yet" : "gone" };
      }
      if (!signal.aborted) setTrouble(whyNotRead(failure));
      throw failure;
    }
  }, [configId]);
  const { value, reading, again } = useWatchedRead<GangwaysPlanAnswer>(configId, read, settled);
  return { answer: value, reading, trouble, again };
}
