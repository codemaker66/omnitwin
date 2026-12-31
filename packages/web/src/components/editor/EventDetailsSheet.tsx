import { useEffect, useRef, type ReactElement } from "react";
import { signInWaitedFor, useDetailsWaiting } from "../../lib/event-details-kept.js";
import { useSignInElsewhere } from "../../lib/sign-in-elsewhere.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { isThresholdActive, usePlannerArrivalStore } from "../../stores/planner-arrival-store.js";
import { EventDetailsPanel } from "./EventDetailsPanel.js";

/**
 * The planner's Event details sheet. It opens when it is asked for, and by
 * itself when something typed in it waits here (event-details-kept.ts): for the
 * person who typed it, once they are signed in again, and with nobody signed
 * in, to say that it does. Once for each of them, so that it can be closed, and
 * not before the arrival's curtain has gone.
 *
 * A component of its own: whether something waits changes with the first letter
 * typed and with each save, and the planner around the sheet is not drawn again for it.
 */
export function EventDetailsSheet({ open, setOpen }: { readonly open: boolean; readonly setOpen: (open: boolean) => void }): ReactElement {
  const configId = useEditorStore((state) => state.configId);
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
  }, [waits, arriving, person, setOpen]);
  useSignInElsewhere(person === null ? signInWaitedFor(configId) : null);
  return <EventDetailsPanel open={open} onClose={() => { setOpen(false); }} />;
}
