import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAnswerInSight } from "../answer-in-sight.js";

// ---------------------------------------------------------------------------
// The answer to a press is held in sight until somebody has the page. How far
// a page really moves is a browser's to show: here, when it is brought back
// and when not.
// ---------------------------------------------------------------------------

/** Where the answer stands from the top of the screen, which is 768 high. It is 40 high itself. */
let top: number;
let glides: number;
/** How often it was brought back: into sight, or by as much as a drawing had moved it. */
let holds: number;

interface PageProps {
  readonly going: boolean;
  readonly read: number;
  readonly says?: string | null;
  /** How far down the screen something lies over the page, as the answer's own `scroll-margin` tells the browser. */
  readonly bar?: number;
}
function Page({ going, read, says = "Nothing was changed.", bar = 0 }: PageProps): ReactElement {
  const said = useAnswerInSight<HTMLParagraphElement>(going);
  return <><p>Read {read} times</p>{going || says === null ? null : <p key={says} ref={said} role="alert" style={{ scrollMarginTop: `${String(bar)}px` }}>{says}</p>}</>;
}
/** A press is answered `at` so far down the screen; then the page can be drawn again. */
function answered(at: number, bar = 0): { readonly again: () => void } {
  let read = 1;
  const { rerender } = render(<Page going read={read} bar={bar} />);
  top = at;
  rerender(<Page going={false} read={read} bar={bar} />);
  expect([glides, holds]).toEqual([1, 0]);
  return { again: () => { read += 1; rerender(<Page going={false} read={read} bar={bar} />); } };
}
/** The page is scrolled until the answer stands there. */
const scrolledTo = (at: number): void => { document.documentElement.scrollTop += top - at; top = at; fireEvent.scroll(document); };
/** What is drawn above it is so much higher now. */
const pushedDown = (by: number): void => { top += by; };

beforeEach(() => {
  document.documentElement.scrollTop = 1_000;
  top = 0;
  glides = 0;
  holds = 0;
  vi.stubGlobal("innerHeight", 768);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, top, 300, 40));
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation((how) => {
    if (typeof how !== "object" || how.behavior !== "instant") { glides += 1; return; }
    holds += 1;
    document.documentElement.scrollTop += top - 700;
    top = 700;
  });
  vi.spyOn(Element.prototype, "scrollBy").mockImplementation(function scrolled(this: Element, how?: ScrollToOptions | number) {
    const by = typeof how === "object" ? how.top ?? 0 : 0;
    holds += 1;
    this.scrollTop += by;
    top -= by;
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
    pushedDown(200);
    page.again();
    expect([holds, top]).toEqual([1, 728]);
    scrolledTo(690);
    pushedDown(-90);
    page.again();
    expect([holds, top]).toEqual([2, 690]);
  });

  it("is left where somebody has scrolled it to, though only a part of it is on the screen there: a drawing takes it back by what it moved it, and no further", () => {
    const page = answered(700);
    for (const at of [738, 755]) scrolledTo(at);
    page.again();
    expect([holds, top]).toEqual([0, 755]);
    pushedDown(300);
    page.again();
    expect([holds, top]).toEqual([1, 755]);
    scrolledTo(-25);
    pushedDown(-60);
    page.again();
    expect([holds, top]).toEqual([2, -25]);
  });

  it("is not taken back by a drawing that comes before the browser has told the page of somebody's scroll", () => {
    const page = answered(700);
    document.documentElement.scrollTop += 400;
    top -= 400;
    page.again();
    expect([holds, top]).toEqual([0, 300]);
  });

  it.each([["come", 41, 19], ["go", -41, -19], ["come, and it scrolls too far", 41, 50]])("is brought back where the browser itself has scrolled for lines that %s above it, though not by what they moved it", (_how, lines, scrolled) => {
    const page = answered(700);
    scrolledTo(755);
    pushedDown(lines - scrolled);
    document.documentElement.scrollTop += scrolled;
    page.again();
    expect([holds, top]).toEqual([1, 755]);
  });

  it("is left where a scroll that the browser has not told of has put it, also where the same drawing brings lines above it", () => {
    const page = answered(700);
    document.documentElement.scrollTop += 400;
    pushedDown(41 - 400);
    page.again();
    expect([holds, top]).toEqual([0, 341]);
    // And out of sight it is let go.
    document.documentElement.scrollTop += 500;
    pushedDown(41 - 500);
    page.again();
    pushedDown(200);
    page.again();
    expect([holds, top]).toEqual([0, 82]);
  });

  it("is brought all the way while the glide to it has shown no more than its edge", () => {
    const page = answered(1_100);
    scrolledTo(750);
    pushedDown(100);
    page.again();
    expect([holds, top]).toEqual([1, 700]);
  });

  it("is brought all the way while a bar at the top still lies over it, and is not taken for in sight there", () => {
    const page = answered(100, 190);
    pushedDown(-20);
    page.again();
    expect([holds, top]).toEqual([1, 700]);
    // Clear of the bar, it is held by as much as it is moved.
    scrolledTo(200);
    pushedDown(-20);
    page.again();
    expect([holds, top]).toEqual([2, 200]);
  });

  it("is left where somebody stopped the glide with a part of it seen, once the glide would be over", () => {
    let clock = 5_000;
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const page = answered(1_100);
    scrolledTo(750);
    clock += 1_001;
    scrolledTo(752);
    pushedDown(100);
    page.again();
    expect([holds, top]).toEqual([1, 752]);
  });

  it("is brought into sight where it is said later than the press ends, and again where it is said in another place since", () => {
    const { rerender } = render(<Page going read={1} />);
    rerender(<Page going={false} read={1} says={null} />);
    expect([glides, holds]).toEqual([0, 0]);
    top = 900;
    rerender(<Page going={false} read={2} />);
    expect([glides, holds, top]).toEqual([0, 1, 700]);
    // As far down as that, and seen in part: another answer is for reading all of it.
    scrolledTo(740);
    rerender(<Page going={false} read={3} says="Accepted by you, 13:00." />);
    expect([holds, top]).toEqual([2, 700]);
  });

  it("is brought into sight again where a page that has no more to scroll cannot take it back", () => {
    const page = answered(700);
    vi.spyOn(Element.prototype, "scrollBy").mockImplementation(() => undefined);
    pushedDown(300);
    page.again();
    expect([holds, top]).toEqual([1, 700]);
  });

  it("is held in a panel that scrolls by itself: that one goes first, and the page by what is left", () => {
    let read = 1;
    const shown = (going: boolean): ReactElement => <div style={{ overflowY: "auto" }} data-testid="panel"><Page going={going} read={read} /></div>;
    const { rerender } = render(shown(true));
    top = 700;
    rerender(shown(false));
    const panel = screen.getByTestId("panel"), page = document.documentElement.scrollTop, went: [Element, number][] = [];
    vi.spyOn(Element.prototype, "scrollBy").mockImplementation(function scrolled(this: Element, how?: ScrollToOptions | number) {
      // The panel has 120 px left to scroll, the page as much as is asked.
      const asked = typeof how === "object" ? how.top ?? 0 : 0, by = this === panel ? Math.min(asked, 120) : asked;
      went.push([this, asked]);
      this.scrollTop += by;
      top -= by;
    });
    pushedDown(300);
    read += 1;
    rerender(shown(false));
    expect(went).toEqual([[panel, 300], [document.documentElement, 180]]);
    expect([top, document.documentElement.scrollTop - page]).toEqual([700, 180]);
  });

  it("is let go as well once it has been held and is then scrolled away", () => {
    const page = answered(900);
    page.again();
    scrolledTo(-100);
    page.again();
    expect(holds).toBe(1);
  });
});
