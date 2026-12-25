// -----------------------------------------------------------------------------
// The live route pass's reading of how smoothly a page draws.
//
// `recordFramesInPage` runs inside the page: the pass hands it to Playwright,
// which sends its source to the browser. So it is self-contained (it uses
// nothing declared outside itself), and this file imports nothing. The rest
// judges what it brought back. They live under src so that a unit test can run
// the very same code (src/__tests__/frame-sample.test.ts).
// -----------------------------------------------------------------------------

export interface FrameSample {
  /** From the start to the first frame, then from each frame to the next. */
  readonly intervalsMs: readonly number[];
  /** How many wheel turns, key presses and pointer moves the page was given meanwhile. */
  readonly inputs: number;
}

export interface FrameRecorder {
  /** Goes on for this long, then stops and hands back everything since the start. */
  readonly finish: (forMs: number) => Promise<FrameSample>;
}

/** Starts at once, so that what the page does while it is being used is on the record too. */
export function recordFramesInPage(): FrameRecorder {
  const inputKinds = ["wheel", "keydown", "pointermove"];
  const intervalsMs: number[] = [];
  let last = performance.now();
  let inputs = 0;
  let finishAt = Number.POSITIVE_INFINITY;
  let finished: (() => void) | null = null;
  const countInput = (): void => { inputs += 1; };
  for (const kind of inputKinds) window.addEventListener(kind, countInput, { capture: true, passive: true });

  const tick = (now: number): void => {
    // The first frame may carry a time a little before the start.
    intervalsMs.push(Math.max(0, now - last));
    last = now;
    if (now >= finishAt) finished?.();
    else requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  return {
    finish: (forMs) => new Promise((resolve) => {
      const end = (): void => {
        clearTimeout(noFrames);
        finished = null;
        for (const kind of inputKinds) window.removeEventListener(kind, countInput, { capture: true });
        resolve({ intervalsMs, inputs });
      };
      // A page that stops drawing altogether still gives its answer: too few frames.
      const noFrames = setTimeout(end, forMs + 5_000);
      finished = end;
      finishAt = performance.now() + forMs;
    }),
  };
}

/** What a sample must meet. */
export interface FrameBudget {
  readonly targetMs: number;
  readonly p95Ms: number;
  readonly sustained: number;
  /** The longest one frame may take while the page is being used; null where nobody uses it. */
  readonly longestMs: number | null;
}

export interface FrameSummary {
  readonly count: number;
  /** Fewer frames than this show nothing, however short each was. */
  readonly fewestFrames: number;
  readonly averageMs: number;
  readonly p95Ms: number;
  readonly maxMs: number;
  readonly overTargetCount: number;
  readonly sustainedOverTarget: number;
  readonly overPassBudgetCount: number;
  readonly sustainedOverPassBudget: number;
  readonly inputs: number;
}

function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index] ?? 0;
}

function sustainedAbove(frames: readonly number[], thresholdMs: number): number {
  let current = 0;
  let max = 0;
  for (const frame of frames) {
    current = frame > thresholdMs ? current + 1 : 0;
    max = Math.max(max, current);
  }
  return max;
}

/** `sampleMs` is the shortest time the sample can have covered. */
export function summarizeFrames({ intervalsMs, inputs }: FrameSample, sampleMs: number, budget: FrameBudget): FrameSummary {
  const total = intervalsMs.reduce((sum, frame) => sum + frame, 0);
  return {
    count: intervalsMs.length,
    fewestFrames: Math.max(1, Math.floor(sampleMs / budget.targetMs / 2)),
    averageMs: intervalsMs.length === 0 ? 0 : total / intervalsMs.length,
    p95Ms: percentile(intervalsMs, 95),
    maxMs: Math.max(0, ...intervalsMs),
    overTargetCount: intervalsMs.filter((frame) => frame > budget.targetMs).length,
    sustainedOverTarget: sustainedAbove(intervalsMs, budget.targetMs),
    overPassBudgetCount: intervalsMs.filter((frame) => frame > budget.p95Ms).length,
    sustainedOverPassBudget: sustainedAbove(intervalsMs, budget.p95Ms),
    inputs,
  };
}

/** Everything about this sample that does not meet the budget, in words; empty when it does. */
export function frameFaults(summary: FrameSummary, budget: FrameBudget): readonly string[] {
  const faults: string[] = [];
  if (summary.count < summary.fewestFrames) {
    faults.push(`only ${String(summary.count)} frames came where at least ${String(summary.fewestFrames)} are needed to judge by`);
  }
  if (summary.p95Ms > budget.p95Ms) {
    faults.push(`one frame in twenty took ${summary.p95Ms.toFixed(1)} ms or more, over ${String(budget.p95Ms)} ms`);
  }
  if (summary.sustainedOverPassBudget > budget.sustained) {
    faults.push(`${String(summary.sustainedOverPassBudget)} frames in a row took over ${String(budget.p95Ms)} ms, more than ${String(budget.sustained)}`);
  }
  if (budget.longestMs !== null) {
    if (summary.maxMs > budget.longestMs) {
      faults.push(`one frame took ${summary.maxMs.toFixed(0)} ms, over ${String(budget.longestMs)} ms`);
    }
    if (summary.inputs === 0) faults.push("the page was given no input while its frames were recorded");
  }
  return faults;
}
