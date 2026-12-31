import { vi } from "vitest";

const MINUTE = 60_000;

/**
 * From here on the page is in a tab that nobody looks at, as Chrome runs one:
 * after five minutes its timers run once a minute, however often they were
 * asked for. What comes in over a line is not held back. It holds for timers
 * started after this, so hide the tab before the page opens its line, and
 * give the timers back before the clock.
 */
export function hideTab(): { readonly show: () => void } {
  const hiddenAtMs = Date.now();
  const every = globalThis.setInterval;
  const late = vi.spyOn(globalThis, "setInterval").mockImplementation(((run: () => void, ms?: number) => {
    let ranAtMs = hiddenAtMs;
    return every(() => {
      const nowMs = Date.now();
      if (nowMs - hiddenAtMs > 5 * MINUTE && nowMs - ranAtMs < MINUTE) return;
      ranAtMs = nowMs;
      run();
    }, ms);
  }) as typeof setInterval);
  return { show: () => { late.mockRestore(); } };
}
