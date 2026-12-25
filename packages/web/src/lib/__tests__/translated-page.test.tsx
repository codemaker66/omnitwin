import { Fragment, type ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const sentry = vi.hoisted(() => ({ captureWarning: vi.fn((_message: string, _tags: Readonly<Record<string, string>>) => Promise.resolve()) }));
vi.mock("../../observability/sentry.js", () => sentry);

const { resetFailureReportsForTests } = await import("../../observability/failure-reports.js");
const { keepGoingWhenTranslated } = await import("../translated-page.js");

const own: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(Node.prototype);

/** Every guard watches the page for as long as the page lives. One left over from an earlier case would do the work of the one that is tried. */
const watching: MutationObserver[] = [];
vi.stubGlobal("MutationObserver", class extends MutationObserver {
  constructor(tell: MutationCallback) {
    super(tell);
    watching.push(this);
  }
});

/**
 * What a browser's translation does: each text is taken out, and a <font> with other words is put where it stood, or beside it first.
 * It comes once the page's own scripts have ended, never straight after React has drawn. A browser does it without the page's own
 * insertBefore and removeChild. happy-dom's replaceWith goes through them, and would pass for a change of React's, so they are as
 * they were while it translates.
 */
async function translate(root: Node, beside = false): Promise<void> {
  await seen();
  const swap = (parent: Node): void => {
    for (const child of [...parent.childNodes]) {
      if (!(child instanceof Text)) { swap(child); continue; }
      const tag: string = "font";
      const words = document.createElement(tag);
      words.textContent = `(${child.data})`;
      if (beside) { child.after(words); child.remove(); } else child.replaceWith(words);
    }
  };
  const guarded: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(Node.prototype);
  Object.defineProperties(Node.prototype, own);
  swap(root);
  Object.defineProperties(Node.prototype, guarded);
  await seen();
}

/** A page hears of its own changes once the script that made them has ended. */
async function seen(): Promise<void> {
  await Promise.resolve();
}

interface Line { readonly sending: boolean; readonly late: boolean; readonly guests: number }
const FIRST: Line = { sending: true, late: false, guests: 80 };

/** A line with a word that comes and goes, one that is put in front of a text, and a number that changes. */
function Status({ sending, late, guests }: Line): ReactNode {
  return <p data-testid="status">{late && <b>Late.</b>}{sending ? "Sending" : null} your enquiry for {guests} guests</p>;
}

/** Rooms in a line, each a text of its own that moves with its key. */
function Rooms({ order }: { readonly order: readonly string[] }): ReactNode {
  return <p data-testid="rooms">{order.map((room) => <Fragment key={room}>{room}</Fragment>)}</p>;
}

afterEach(async () => {
  cleanup();
  Object.defineProperties(Node.prototype, own);
  await seen();
  for (const guard of watching.splice(0)) guard.disconnect();
  resetFailureReportsForTests();
  sentry.captureWarning.mockClear();
});

// That such a page is lost without this, recovery screen and all, only a real browser shows: e2e/day-board.spec.ts.
describe("a page the browser has translated", () => {
  it.each([
    ["takes a word away", { ...FIRST, sending: false }, "( your enquiry for )(80)( guests)"],
    ["puts something in front of a word", { ...FIRST, late: true }, "Late.(Sending)( your enquiry for )(80)( guests)"],
    ["changes a number", { ...FIRST, guests: 95 }, "(Sending)( your enquiry for )95( guests)"],
  ])("says what it now says when React %s", async (_what, next, line) => {
    keepGoingWhenTranslated();
    const view = render(<Status {...FIRST} />);
    await translate(screen.getByTestId("status"));
    view.rerender(<Status {...next} />);
    await seen();
    expect(screen.getByTestId("status").textContent).toBe(line);
    cleanup();
    expect(screen.queryByTestId("status")).toBeNull();
    expect(sentry.captureWarning).not.toHaveBeenCalled();
  });

  it("knows a text's own words from its neighbour's when they are put beside it first", async () => {
    keepGoingWhenTranslated();
    const view = render(<Status {...FIRST} />);
    const line = screen.getByTestId("status");
    await translate(line, true);
    view.rerender(<Status {...FIRST} sending={false} guests={95} />);
    await seen();
    expect(line.textContent).toBe("( your enquiry for )95( guests)");
  });

  it.each([
    ["to the end", ["Saloon.", "Grand Hall.", "Library."], "(Saloon.)Grand Hall.Library."],
    ["in front of another", ["Library.", "Grand Hall.", "Saloon."], "(Library.)Grand Hall.(Saloon.)"],
  ])("leaves no words behind where React moves a text %s", async (_where, order, line) => {
    keepGoingWhenTranslated();
    const view = render(<Rooms order={["Grand Hall.", "Library.", "Saloon."]} />);
    await translate(screen.getByTestId("rooms"));
    view.rerender(<Rooms order={order} />);
    await seen();
    expect(screen.getByTestId("rooms").textContent).toBe(line);
  });

  it("translates a changed number again, and changes it again", async () => {
    keepGoingWhenTranslated();
    const view = render(<Status {...FIRST} />);
    const line = screen.getByTestId("status");
    await translate(line);
    view.rerender(<Status {...FIRST} guests={95} />);
    await seen();
    await translate(line);
    expect(line.textContent).toContain("(95)");
    view.rerender(<Status {...FIRST} guests={110} />);
    await seen();
    expect(line.textContent).toContain("110");
    expect(line.textContent).not.toMatch(/80|95/u);
  });

  it("changes nothing in a page nobody translated", () => {
    keepGoingWhenTranslated();
    const parent = document.createElement("div"), last = document.createElement("i"), first = document.createElement("b");
    parent.append(last);
    expect(parent.insertBefore(first, last)).toBe(first);
    expect([...parent.children]).toEqual([first, last]);
    expect(parent.removeChild(first)).toBe(first);
    expect([...parent.children]).toEqual([last]);
    expect(parent.appendChild(first)).toBe(first);
    expect([...parent.children]).toEqual([last, first]);
    expect(sentry.captureWarning).not.toHaveBeenCalled();
  });
});

describe("a page nobody translated that lost a part of itself", () => {
  /** A line of two parts; the second is the one that goes missing. */
  function Parts({ late, sending }: { readonly late: boolean; readonly sending: boolean }): ReactNode {
    return <p data-testid="parts">Your enquiry. {late && <b>Late.</b>}{sending && <i>Sending to the Grand Hall</i>}</p>;
  }

  it.each([
    ["take it away", "removeChild", { late: false, sending: false }, "Your enquiry. "],
    ["put something in front of it", "insertBefore", { late: true, sending: true }, "Your enquiry. Late."],
  ])("stays open when React goes to %s, and tells the error service once, without a word of the page", async (_what, doing, next, line) => {
    keepGoingWhenTranslated();
    const views = [render(<Parts late={false} sending />), render(<Parts late={false} sending />)];
    await seen();
    for (const part of document.querySelectorAll("i")) part.remove();
    for (const view of views) view.rerender(<Parts {...next} />);
    expect(screen.getAllByTestId("parts").map((part) => part.textContent)).toEqual([line, line]);
    expect(sentry.captureWarning.mock.calls).toEqual([["Venviewer failure: page-not-as-drawn", { failure: "page-not-as-drawn", doing, missing: "i", within: "p" }]]);
  });
});
