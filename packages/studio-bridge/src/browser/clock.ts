import type { ClockPort, TimerId } from "../ports/index.js";

/** The page's clocks and timers. */
export function browserClock(): ClockPort {
  const set = new Map<TimerId, ReturnType<typeof setTimeout>>();
  const listeners = new Set<(id: TimerId) => void>();
  const clearTimer = (id: TimerId): void => {
    clearTimeout(set.get(id));
    set.delete(id);
  };
  return {
    wallNow: () => Date.now(),
    monotonicNow: () => performance.now(),
    setTimer: (id, afterMs) => {
      clearTimer(id);
      set.set(id, setTimeout(() => {
        set.delete(id);
        for (const listener of [...listeners]) listener(id);
      }, afterMs));
    },
    clearTimer,
    onTimer: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
