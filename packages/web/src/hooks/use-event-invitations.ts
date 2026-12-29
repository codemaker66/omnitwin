import { useCallback, useEffect, useState } from "react";
import { takeUpFirst, type TakingUp } from "../lib/take-up-first.js";

export interface EventInvitations {
  /** Null while the answer is on its way. */
  readonly taking: TakingUp | null;
  /** Tells one asking from the next, so that a page can read afresh after each. */
  readonly asking: string;
  readonly again: () => void;
}

/** Takes up the invitations of one account before a page reads: `userId` is null where there is none to ask for. */
export function useEventInvitations(userId: string | null): EventInvitations {
  const [revision, setRevision] = useState(0);
  const [held, setHeld] = useState<{ readonly asking: string; readonly taking: TakingUp } | null>(null);
  const again = useCallback(() => { setRevision((value) => value + 1); }, []);
  const asking = JSON.stringify([userId, revision]);

  useEffect(() => {
    if (userId === null) return;
    const controller = new AbortController();
    void takeUpFirst(controller.signal).then((taking) => {
      if (!controller.signal.aborted) setHeld({ asking, taking });
    });
    return () => { controller.abort(); };
  }, [asking, userId]);

  return { taking: held?.asking === asking ? held.taking : null, asking, again };
}
