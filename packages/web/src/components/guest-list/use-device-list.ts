import { createContext, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { GuestListStore } from "../../lib/guest-list/store.js";
import { useGuestListStore } from "../../stores/guest-list-store.js";

export const DeviceListContext = createContext<GuestListStore | null>(null);

/**
 * Reads the device every time the page mounts: removes lists past their day,
 * then opens this plan's list, or, when the page state already holds it (the
 * planner went to another page of the app and came back), takes up what
 * another tab did meanwhile. Answers false until that read has returned: the
 * page stays in its opening state till then, so nothing can be typed over a
 * list the page has not yet seen.
 */
function useOpenedList(planId: string, store: GuestListStore): boolean {
  const [read, setRead] = useState(false);
  /** A sweep of this mount removed this plan's list. Kept through React's second run of the effect in development. */
  const sweptHere = useRef(false);
  useEffect(() => {
    const left = new AbortController();
    // Read afresh after each wait: the planner may leave while one runs.
    const gone = (): boolean => left.signal.aborted;
    void (async () => {
      // The sweep goes first, so a list past its removal day is not shown. That holds when this
      // sweep gets the lock: when another tab holds the lock past the bound, the sweep removes
      // nothing this time, and the list is opened.
      try {
        if ((await store.sweep(Date.now())).includes(planId)) sweptHere.current = true;
      } catch {
        // A tidy-up only: the list still opens.
      }
      if (gone()) return;
      const page = useGuestListStore.getState();
      const mount = { sweptHere: sweptHere.current };
      if (page.planId !== planId) await page.open(planId, store, undefined, mount);
      else await page.refresh(mount);
      // In one step with its effects, as when the page state itself changes: the desk is never on the page half set up.
      if (!gone()) flushSync(() => { setRead(true); });
    })();
    return () => { left.abort(); };
  }, [planId, store]);
  return read;
}

/**
 * A change waiting to be kept is kept as the tab goes out of sight, and as the
 * page is left (a close, a reload, a move to another site): the save starts at
 * once, without waiting out the autosave, and once the page has gone nothing is
 * tried again. Nothing is written in the first moments after a change, and a
 * save started as a tab closes may not finish, so while a change is waiting to
 * be kept, or being kept, the browser is asked to confirm leaving: the page
 * state asks, not this page, so it asks whatever page of the app is showing.
 * When the page is seen again, or its window gains focus, what another tab did
 * to the list is taken up, unless a change here is still unsaved. A page the
 * browser brings back from its back-forward cache is on the screen again.
 */
function useKeepWhenHidden(): void {
  useEffect(() => {
    const takeUp = (): void => { void useGuestListStore.getState().refresh(); };
    const keep = (): void => { void useGuestListStore.getState().flush(); };
    const gone = (): void => { useGuestListStore.getState().pageGone(); };
    const back = (event: PageTransitionEvent): void => {
      if (event.persisted) useGuestListStore.getState().pageHere();
    };
    const onVisibility = (): void => {
      if (document.visibilityState === "hidden") keep();
      else takeUp();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", takeUp);
    window.addEventListener("pagehide", gone);
    window.addEventListener("pageshow", back);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", takeUp);
      window.removeEventListener("pagehide", gone);
      window.removeEventListener("pageshow", back);
    };
  }, []);
}

export function useDeviceList(planId: string, store: GuestListStore): boolean {
  const read = useOpenedList(planId, store);
  useEffect(() => {
    useGuestListStore.getState().pageHere();
    return () => { useGuestListStore.getState().pageGone(); };
  }, []);
  useKeepWhenHidden();
  return read;
}
