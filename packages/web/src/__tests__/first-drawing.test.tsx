import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createMemoryRouter } from "react-router-dom";

// ---------------------------------------------------------------------------
// Where the planner opens, the app draws its curtain in the task in which its
// first file runs (main.tsx, T-1080). Left to a task of React's own, that waited
// behind the answers to the planner's many files.
// ---------------------------------------------------------------------------

/** What the screen said when each of the things after the first drawing was started. */
const said = new Map<string, string | null | undefined>();
/** What of the app has begun to run, in order. */
const ran: string[] = [];

/** Runs the app's first file, for a visitor who comes to `address`. */
async function open(address: string): Promise<void> {
  const note = (what: string) => () => { said.set(what, document.getElementById("root")?.textContent); };
  vi.doMock("../router.js", () => {
    ran.push("its pages");
    const router = createMemoryRouter([
      { path: "/new", element: <p>The new page</p> },
      { path: "/plan", element: <p>The curtain</p> },
    ], { initialEntries: [address] });
    return { router };
  });
  vi.doMock("../observability/sentry.js", () => ({ initBrowserSentry: note("fault reports"), captureBoundaryError: vi.fn() }));
  vi.doMock("../lib/push-worker.js", () => ({ registerPushWorker: note("push worker") }));
  window.history.replaceState(null, "", address);
  await import("../main.js");
}

beforeEach(() => {
  vi.resetModules();
  // The app tidies this device half a minute after it opened.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  document.body.innerHTML = '<div id="root"><p>Opening Venviewer…</p></div>';
  said.clear();
  ran.length = 0;
});
afterEach(async () => {
  // The profiler comes behind the page (components/PerfOverlayMount.tsx). When the next case began while it was on its way, the
  // runner laid that case's stand-ins twice and took them away in between, and the app opened its real pages.
  await vi.dynamicImportSettled();
  Reflect.deleteProperty(window, "__vvAppRuns");
  vi.useRealTimers();
  for (const mocked of ["../router.js", "../observability/sentry.js", "../lib/push-worker.js"]) vi.doUnmock(mocked);
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
});

it("the planner's curtain stands before anything else is begun", async () => {
  await open("/plan");
  expect([...said]).toEqual([["fault reports", "The curtain"], ["push worker", "The curtain"]]);
});

// The planner's heavy files wait for that word, and a phone needs a tenth of a second for the rest (lib/app-runs.ts).
it("says that it runs before the rest of it does", async () => {
  Object.defineProperty(window, "__vvAppRuns", { configurable: true, value: () => { ran.push("the word"); } });
  await open("/plan");
  expect(ran).toEqual(["the word", "its pages"]);
});

// Drawn at once, it would only show its waiting screen first: its own code is nearly there.
it("any other page is left to React, which draws it in one go with its code", async () => {
  await open("/new");
  expect([...said]).toEqual([["fault reports", "Opening Venviewer…"], ["push worker", "Opening Venviewer…"]]);
  await vi.waitFor(() => { expect(document.getElementById("root")?.textContent).toBe("The new page"); });
});
