import { act, cleanup, render, screen } from "@testing-library/react";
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
function Status({ sending, late }: { readonly sending: boolean; readonly late: boolean }): React.ReactElement {
  return <p data-testid="status">{late && <b>Late.</b>}{sending ? "Sending" : null} your enquiry</p>;
}

const own = { removeChild: Node.prototype.removeChild, insertBefore: Node.prototype.insertBefore };

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => {
  Object.assign(Node.prototype, own);
  cleanup();
  vi.restoreAllMocks();
});

describe("a page the browser has translated", () => {
  it.each([
    ["takes a word away", { sending: false, late: false }],
    ["puts something in front of a word", { sending: true, late: true }],
  ])("is lost when React %s, unless told to keep going", (_what, next) => {
    const first = render(<Status sending late={false} />);
    translate(screen.getByTestId("status"));
    expect(() => { first.rerender(<Status {...next} />); }).toThrow();
    cleanup();

    keepGoingWhenTranslated();
    const second = render(<Status sending late={false} />);
    translate(screen.getByTestId("status"));
    act(() => { second.rerender(<Status {...next} />); });
    const line = screen.getByTestId("status");
    expect(line.textContent).toContain("( your enquiry)");
    expect(line.textContent.includes("Late.")).toBe(next.late);
    second.unmount();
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
