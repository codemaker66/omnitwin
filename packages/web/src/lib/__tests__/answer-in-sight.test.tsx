import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAnswerInSight } from "../answer-in-sight.js";

// ---------------------------------------------------------------------------
// The answer to a press is held in sight until somebody has the page. How far
// a page really moves is a browser's to show: here, when it is brought back
// and when not.
// ---------------------------------------------------------------------------

/** Where the answer stands from the top of the screen, which is 768 high. */
let top: number;
let glides: number;
let holds: number;

function Page({ going, read }: { readonly going: boolean; readonly read: number }): ReactElement {
  const said = useAnswerInSight<HTMLParagraphElement>(going);
  return <><p>Read {read} times</p>{going ? null : <p ref={said} role="alert">Nothing was changed.</p>}</>;
}
/** A press is answered `at` so far down the screen; then the page can be drawn again. */
function answered(at: number): { readonly again: () => void } {
  let read = 1;
  const { rerender } = render(<Page going read={read} />);
  top = at;
  rerender(<Page going={false} read={read} />);
  expect([glides, holds]).toEqual([1, 0]);
  return { again: () => { read += 1; rerender(<Page going={false} read={read} />); } };
}
const scrolledTo = (at: number): void => { top = at; fireEvent.scroll(document); };

beforeEach(() => {
  top = 0;
  glides = 0;
  holds = 0;
  vi.stubGlobal("innerHeight", 768);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top, 300, 40));
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation((how) => {
    if (typeof how !== "object" || how.behavior !== "instant") { glides += 1; return; }
    holds += 1;
    top = 700;
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the answer to a press", () => {
  it("is not brought into sight before there is one, however often the page is drawn", () => {
    const { rerender } = render(<Page going={false} read={1} />);
    rerender(<Page going={false} read={2} />);
    rerender(<Page going read={2} />);
    expect(screen.queryByRole("alert")).toBeNull();
    expect([glides, holds]).toEqual([0, 0]);
  });

  it("glides into sight, and is held there by every drawing", () => {
    const page = answered(900);
    page.again();
    top = 1_200;
    page.again();
    expect([glides, holds, top]).toEqual([1, 2, 700]);
  });

  it.each(["wheel", "touchstart", "pointerdown", "keydown"])("is let go from somebody's first %s on", (kind) => {
    const page = answered(700);
    document.body.dispatchEvent(new Event(kind, { bubbles: true }));
    page.again();
    expect(holds).toBe(0);
  });

  it.each([["at once", [-300]], ["bit by bit", [400, 100, -39, -41]], ["over the lower edge", [760, 768]]])(
    "is let go when a scroll with none of those takes it out of sight, %s: the scrollbar's, or a screen reader's", (_how, places) => {
      const page = answered(700);
      for (const at of places) scrolledTo(at);
      page.again();
      expect(holds).toBe(0);
      // For good: it may come past again on their way.
      scrolledTo(300);
      page.again();
      expect(holds).toBe(0);
    });

  it("is still held after a scroll that leaves it in sight, and while the page glides to it from further up", () => {
    const page = answered(1_100);
    for (const at of [1_000, 850, 728]) scrolledTo(at);
    page.again();
    scrolledTo(690);
    page.again();
    expect(holds).toBe(2);
  });

  it("is let go as well once it has been held and is then scrolled away", () => {
    const page = answered(900);
    page.again();
    scrolledTo(-100);
    page.again();
    expect(holds).toBe(1);
  });
});
