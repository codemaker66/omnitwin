/** The timers set so far, held no longer than Node itself holds them. */
type Timers = Set<WeakRef<ReturnType<typeof setTimeout>>>;

/** `sets` itself, noting each timer that it sets. */
function noting<Sets extends typeof setTimeout | typeof setInterval>(sets: Sets, into: Timers): Sets {
  return new Proxy(sets, {
    apply(real, self, given: Parameters<Sets>): ReturnType<typeof setTimeout> {
      const timer: ReturnType<typeof setTimeout> = Reflect.apply(real, self, given);
      into.add(new WeakRef(timer));
      return timer;
    },
  });
}

/**
 * A browser that closes a page drops the timers that the page had set. At the end of a test file the runner takes the
 * document away and leaves them, for they are Node's own, and the process ends a moment later. One that came in that
 * moment met no document, and the run was red with every case green (30 December 2026). So every test file starts with
 * this, and what it returns is the file's last hook: it drops whatever the page has still set.
 */
export function timersOfThePage(): () => void {
  const set: Timers = new Set();
  const drop = globalThis.clearTimeout;
  globalThis.setTimeout = noting(globalThis.setTimeout, set);
  globalThis.setInterval = noting(globalThis.setInterval, set);
  return () => {
    for (const timer of set) drop(timer.deref());
    set.clear();
  };
}
