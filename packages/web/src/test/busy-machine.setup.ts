// Runs every page test as if on a busy machine, so that a case which looks a
// moment too early goes red every time and not once in a hundred runs.
//
// Two things happen on a busy machine that do not on an idle one:
//  1. a drawing takes longer than 5 ms, and React then gives the machine back
//     between that drawing and the effects that follow it;
//  2. the test's own wait wakes up in that gap, because its timer is due.
// Here (1) every drawing takes 6 ms, and (2) some 80 microtasks after the page
// has changed the machine is gone for 4 ms.
//
// Red here and green without it: the case reads, presses or counts right after
// it saw something appear or go, before the page's next step has run.
import { createElement, Profiler, type ComponentType, type ReactElement, type ReactNode } from "react";
import { afterAll, beforeAll, vi } from "vitest";

const clock = performance.now.bind(performance);
const spin = (ms: number): void => {
  const until = clock() + ms;
  while (clock() < until) { /* the machine is busy */ }
};

type Wrapper = ComponentType<{ readonly children: ReactNode }>;

function slowed(inner: Wrapper | undefined): Wrapper {
  return function BusyMachine({ children }): ReactElement {
    return createElement(Profiler, { id: "busy", onRender: () => { spin(6); } }, inner === undefined ? children : createElement(inner, null, children));
  };
}

vi.mock("@testing-library/react", async (importOriginal) => {
  const library = await importOriginal<typeof import("@testing-library/react")>();
  type Options = { readonly wrapper?: Wrapper } | undefined;
  return {
    ...library,
    render: (page: ReactElement, options?: Options) => library.render(page, { ...options, wrapper: slowed(options?.wrapper) }),
    renderHook: (hook: (props: unknown) => unknown, options?: Options) => library.renderHook(hook, { ...options, wrapper: slowed(options?.wrapper) }),
  };
});

const microtask = queueMicrotask;
let watcher: MutationObserver | null = null;
beforeAll(() => {
  if (typeof document === "undefined") return;
  let waiting = false;
  watcher = new MutationObserver(() => {
    if (waiting) return;
    waiting = true;
    let turns = 80;
    const turn = (): void => {
      turns -= 1;
      if (turns > 0) { microtask(turn); return; }
      waiting = false;
      spin(4);
    };
    microtask(turn);
  });
  watcher.observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
});
afterAll(() => { watcher?.disconnect(); });
