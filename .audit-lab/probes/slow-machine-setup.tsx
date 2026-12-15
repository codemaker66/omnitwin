import { afterAll, afterEach, beforeEach } from "vitest";
import { appendFileSync, mkdirSync } from "node:fs";

// The order of events a slow, busy machine produces, made to happen every time. (1) Every React commit takes longer
// than the scheduler's 5 ms slice, so the commit's passive effects wait for the next task. (2) After every change to
// the page the thread is busy for 2 ms, so a test step that was waiting for that change comes due before that next
// task. Nothing else is changed. A case that passes here does not depend on a passive effect having run before its
// next step.
const busy = (ms: number): void => { const until = performance.now() + ms; while (performance.now() < until) { /* busy */ } };
let commits = 0;
let stalls = 0;
(globalThis as unknown as Record<string, unknown>).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
  isDisabled: false,
  supportsFiber: true,
  renderers: new Map<number, unknown>(),
  inject(): number { return 1; },
  onScheduleFiberRoot(): void { /* not used */ },
  onCommitFiberRoot(): void { commits += 1; busy(6); },
  onCommitFiberUnmount(): void { /* not used */ },
  onPostCommitFiberRoot(): void { /* not used */ },
  setStrictMode(): void { /* not used */ },
  checkDCE(): void { /* not used */ },
};

let observer: MutationObserver | null = null;
beforeEach(() => {
  observer = new MutationObserver(() => {
    let hops = 0;
    const hop = (): void => {
      hops += 1;
      if (hops < 40) { queueMicrotask(hop); return; }
      stalls += 1;
      busy(2);
    };
    queueMicrotask(hop);
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, characterData: true });
});
afterEach(() => {
  observer?.disconnect();
  observer = null;
});
afterAll(() => {
  const dir = `${process.env.LAB_OUT ?? "."}/notes`;
  mkdirSync(dir, { recursive: true });
  appendFileSync(`${dir}/${process.env.LAB_NOTES_FILE ?? "slow-machine"}.jsonl`,
    JSON.stringify({ id: "slow-machine-harness", data: { commitsMadeSlow: commits, stallsAfterPageChanges: stalls } }) + String.fromCharCode(10));
});
