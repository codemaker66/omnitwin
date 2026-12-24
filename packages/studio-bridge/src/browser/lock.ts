import type { LockPort } from "../ports/index.js";

/** The browser's locks, as far as the bridge asks for them. */
export interface LockRequests {
  request(name: string, options: { readonly signal: AbortSignal }, held: () => Promise<void>): Promise<unknown>;
}

/** One tab sends for a plan. The browser gives the lock to the next tab by itself when a page goes. */
export function browserLock(locks: LockRequests | undefined): LockPort {
  return {
    available: locks !== undefined,
    hold: (name, onHeld) => {
      const stop = new AbortController();
      let giveBack = (): void => undefined;
      const until = new Promise<void>((resolve) => { giveBack = resolve; });
      let told = false;
      const hold = (): void => {
        if (told || stop.signal.aborted) return;
        told = true;
        onHeld();
      };
      locks?.request(name, { signal: stop.signal }, () => {
        hold();
        return until;
      }).catch(() => {
        // Not this page's own "no longer": the browser gives no locks here after all. A tab that waited for one for ever
        // would never save, so this one sends as where there are none, and the revision keeps two apart.
        hold();
      });
      return () => {
        giveBack();
        stop.abort();
      };
    },
  };
}
