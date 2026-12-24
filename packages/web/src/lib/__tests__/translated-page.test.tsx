import { Component, type ReactNode } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

/** What the page shows for a view that is lost, as the app's own recovery screen does. */
class Recovery extends Component<{ readonly children: ReactNode }, { readonly lost: boolean }> {
  override state = { lost: false };
  static getDerivedStateFromError(): { readonly lost: boolean } { return { lost: true }; }
  override render(): ReactNode { return this.state.lost ? <p>Something went wrong</p> : this.props.children; }
}

/** Draws the line, has the browser translate it, and lets React change it. */
function changeInATranslatedPage(next: { readonly sending: boolean; readonly late: boolean }): void {
  const view = render(<Recovery><Status sending late={false} /></Recovery>);
  translate(screen.getByTestId("status"));
  view.rerender(<Recovery><Status {...next} /></Recovery>);
}

const own: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(Node.prototype);

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => {
  cleanup();
  Object.defineProperties(Node.prototype, own);
  vi.restoreAllMocks();
});

describe("a page the browser has translated", () => {
  const changes = [
    ["takes a word away", { sending: false, late: false }],
    ["puts something in front of a word", { sending: true, late: true }],
  ] as const;

  it.each(changes)("is lost when React %s (what the guard is for)", (_what, next) => {
    changeInATranslatedPage(next);
    expect(screen.getByText("Something went wrong")).toBeTruthy();
  });

  it.each(changes)("stays in use when React %s and the page was told to keep going", (_what, next) => {
    keepGoingWhenTranslated();
    changeInATranslatedPage(next);
    expect(screen.queryByText("Something went wrong")).toBeNull();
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
