import { createRequire } from "node:module";

// React works in turns of five milliseconds: it draws, does what comes after the
// drawing, and draws again. Once the five are over it hands the machine back and
// goes on a moment later. On a machine with too much to do they are over after
// the first piece, and a test that has just found what it waited for then looks
// at a page that is half way through. On 26 December 2026 that decided 197 of
// the 25,396 page tests: green on a quick machine, red on a slow one.

/** The part of React's scheduler that says how long a turn is. */
interface Turns {
  /** As drawings a second. Nought is React's own five milliseconds. */
  readonly unstable_forceFrameRate: (drawingsASecond: number) => void;
}

function hasTurns(scheduler: unknown): scheduler is Turns {
  return typeof scheduler === "object" && scheduler !== null && "unstable_forceFrameRate" in scheduler
    && typeof scheduler.unstable_forceFrameRate === "function";
}

/** The very copy that draws the pages: react-dom's own. */
function reactsScheduler(): Turns {
  const scheduler: unknown = createRequire(createRequire(import.meta.url).resolve("react-dom/package.json"))("scheduler");
  if (!hasTurns(scheduler)) throw new Error("React's scheduler no longer takes the length of its turns (src/test/react-turns.ts)");
  return scheduler;
}

const scheduler = reactsScheduler();

/**
 * React's turn ends when its work is done, so what a test sees does not depend on how quick its machine is. Every test
 * file starts like this. After five seconds the turn ends all the same: work without an end would otherwise keep the
 * test's own time limit from being heard.
 */
export function turnsEndWithTheWork(): void {
  scheduler.unstable_forceFrameRate(1 / 5);
}

/**
 * React's turns as a browser has them, five milliseconds, for a test of what is seen or pressed between two pieces of
 * its work. Returns the way back.
 */
export function turnsAsInABrowser(): () => void {
  scheduler.unstable_forceFrameRate(0);
  return turnsEndWithTheWork;
}
