import type { ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { keepGoingWhenTranslated } from "../translated-page.js";

/** What a browser's translation does: each text is taken out, and a <font> with other words is put where it stood. */
function translate(root: Node): void {
  for (const child of [...root.childNodes]) {
    if (!(child instanceof Text)) { translate(child); continue; }
    const tag: string = "font";
    const words = document.createElement(tag);
    words.textContent = `(${child.data})`;
    child.replaceWith(words);
  }
}

/** A line with a word that comes and goes, and one that is put in front of a text. */
function Status({ sending, late }: { readonly sending: boolean; readonly late: boolean }): ReactNode {
  return <p data-testid="status">{late && <b>Late.</b>}{sending ? "Sending" : null} your enquiry</p>;
}

const own: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(Node.prototype);

afterEach(() => {
  cleanup();
  Object.defineProperties(Node.prototype, own);
});

// That such a page is lost without this, recovery screen and all, only a real browser shows: e2e/day-board.spec.ts.
describe("a page the browser has translated", () => {
  it.each([
    ["takes a word away", { sending: false, late: false }],
    ["puts something in front of a word", { sending: true, late: true }],
  ])("stays in use when React %s", (_what, next) => {
    keepGoingWhenTranslated();
    const view = render(<Status sending late={false} />);
    translate(screen.getByTestId("status"));
    view.rerender(<Status {...next} />);
    const line = screen.getByTestId("status").textContent ?? "";
    expect(line).toContain("( your enquiry)");
    expect(line.includes("Late.")).toBe(next.late);
    cleanup();
    expect(screen.queryByTestId("status")).toBeNull();
  });

  it("changes nothing in a page nobody translated", () => {
    keepGoingWhenTranslated();
    const parent = document.createElement("div"), last = document.createElement("i"), first = document.createElement("b");
    parent.append(last);
    expect(parent.insertBefore(first, last)).toBe(first);
    expect([...parent.children]).toEqual([first, last]);
    expect(parent.removeChild(first)).toBe(first);
    expect([...parent.children]).toEqual([last]);
  });
});
