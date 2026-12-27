import { useEffect, useRef, useState } from "react";
import { signInWaitedFor, useDetailsWaiting } from "../../lib/event-details-kept.js";
import { useSignInElsewhere } from "../../lib/sign-in-elsewhere.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { isThresholdActive, usePlannerArrivalStore } from "../../stores/planner-arrival-store.js";

/**
 * Whether the Event details sheet is open on the planner. It opens when it is
 * asked for, and by itself when something typed in it waits here
 * (event-details-kept.ts): for the person who typed it, once they are signed in
 * again, and with nobody signed in, to say that it does. Once for each of
 * them, so that it can be closed, and not before the arrival's curtain has gone.
 */
export function useEventDetailsOpen(configId: string | null): readonly [boolean, (open: boolean) => void] {
  const [open, setOpen] = useState(false);
  const person = useAuthStore((state) => state.user?.id ?? null);
  const waits = useDetailsWaiting(configId, person) !== null;
  const arriving = usePlannerArrivalStore((state) => isThresholdActive(state.phase));
  const openedFor = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!waits) openedFor.current = undefined;
    else if (!arriving && openedFor.current !== person) {
      openedFor.current = person;
      setOpen(true);
    }
  }, [waits, arriving, person]);
  useSignInElsewhere(person === null ? signInWaitedFor(configId) : null);
  return [open, setOpen];
}
