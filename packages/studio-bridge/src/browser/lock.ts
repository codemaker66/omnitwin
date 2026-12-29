import type { LockPort } from "../ports/index.js";

/** The browser's locks, as far as the bridge asks for them. */
export interface LockRequests {
  request(name: string, options: { readonly signal?: AbortSignal; readonly steal?: boolean }, held: () => Promise<void>): Promise<unknown>;
}

/** What a request is refused with when the page slept, or another tab took the lock: it says nothing against asking again. */
const PASSES: readonly unknown[] = ["AbortError", "InvalidStateError"];
const nameOf = (refusal: unknown): unknown => (typeof refusal === "object" && refusal !== null && "name" in refusal ? refusal.name : null);

/** How long a page that was refused while it waited leaves it before it asks again: a browser that refused every time would be asked without end. */
const AGAIN_MS = 1_000;

/**
 * One tab sends for a plan. The browser gives the lock to the next tab by itself when a page goes, and Safari also when
 * it puts one to sleep. The page is told so only once it is awake.
 */
export function browserLock(locks: LockRequests | undefined): LockPort {
  return {
    available: locks !== undefined,
    hold: (name, onChange, take) => {
      const stop = new AbortController();
      let giveBack = (): void => undefined;
      const until = new Promise<void>((resolve) => { giveBack = resolve; });
      let has = false;
      const change = (now: boolean): void => {
        if (has === now || stop.signal.aborted) return;
        has = now;
        onChange(now);
      };
      // The standard takes no signal together with `steal`. One that is taken is there at once, so there is no wait to stop.
      const ask = (how: { readonly signal: AbortSignal } | { readonly steal: true }): void => {
        if (stop.signal.aborted) return;
        locks?.request(name, how, () => {
          change(true);
          return until;
        }).catch((refusal: unknown) => {
          if (!PASSES.includes(nameOf(refusal))) {
            // The browser gives no locks here after all. A tab that waited for one for ever would never save, so this one
            // sends as where there are none, and the revision keeps two apart.
            change(true);
            return;
          }
          const had = has;
          change(false);
          if (had) ask({ signal: stop.signal });
          else setTimeout(() => { ask({ signal: stop.signal }); }, AGAIN_MS);
        });
      };
      ask(take ? { steal: true } : { signal: stop.signal });
      return () => {
        stop.abort();
        giveBack();
      };
    },
  };
}
