import { nextBackoffMs } from "../pages/diary/lib/live-protocol.js";

// ---------------------------------------------------------------------------
// What a page nobody looks at leaves until somebody does.
//
// Staff keep the Diary, the Day Board and a desk open in tabs all day. Every
// hidden one read again at each change, and after a restart of the server all
// of them came back in the same second as the page in view.
// ---------------------------------------------------------------------------

export function isHidden(): boolean {
  return document.visibilityState === "hidden";
}

/** Runs `read` now on a page in view. On a hidden one it is owed, however
 *  often it is asked for, and runs once when the page is looked at. */
export function readWhenLookedAt(read: () => void): { readonly ask: () => void; readonly stop: () => void } {
  let owed = false;
  const onShown = (): void => {
    if (!owed || isHidden()) return;
    owed = false;
    read();
  };
  document.addEventListener("visibilitychange", onShown);
  return {
    ask: () => {
      if (isHidden()) owed = true;
      else read();
    },
    stop: () => { document.removeEventListener("visibilitychange", onShown); },
  };
}

/** The most that is added to the wait before a dropped line is made again:
 *  hardly anything where somebody is looking, widely where nobody is. */
export const RETURN_SPREAD_MS = { inView: 1_500, hidden: 10_000 } as const;

/**
 * Makes a dropped line again after the wait its try calls for, spread so that
 * an office does not come back in one moment. A page that was hidden when the
 * line dropped does not sit the wait out once it is looked at. A line that a
 * hidden page needs as soon as one in view gives its own `hiddenSpreadMs`.
 * Returns how to call it off.
 */
export function comeBack(attempt: number, connect: () => void, hiddenSpreadMs: number = RETURN_SPREAD_MS.hidden): () => void {
  const hidden = isHidden();
  const spread = Math.random() * (hidden ? hiddenSpreadMs : RETURN_SPREAD_MS.inView);
  const callOff = (): void => {
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", onShown);
  };
  const go = (): void => {
    callOff();
    connect();
  };
  const onShown = (): void => { if (!isHidden()) go(); };
  const timer = window.setTimeout(go, nextBackoffMs(attempt) + spread);
  if (hidden) document.addEventListener("visibilitychange", onShown);
  return callOff;
}
