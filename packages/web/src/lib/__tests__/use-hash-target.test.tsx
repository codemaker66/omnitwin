import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installShortGlides, scrollToTarget } from "../use-hash-target.js";

// ---------------------------------------------------------------------------
// "Ask about a date" stands at the top of a long page and its form near the
// end. The browser's own glide between them took three quarters of a second on
// a phone; now only its last half window is a glide.
// ---------------------------------------------------------------------------

const moves: string[] = [];
let away = 0;
let remove: () => void = () => undefined;

beforeEach(() => {
  moves.length = 0;
  vi.stubGlobal("innerHeight", 800);
  vi.spyOn(window, "scrollBy").mockImplementation((...args: unknown[]) => {
    const [to] = args as [ScrollToOptions];
    moves.push(`${String(to.behavior)} by ${String(to.top)}`);
    away -= to.top ?? 0;
  });
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => { moves.push("glide to it"); });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, away, 100, 100));
  remove = installShortGlides();
});
afterEach(() => {
  remove();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const aFrame = (): Promise<void> => new Promise((resolve) => { requestAnimationFrame(() => { resolve(); }); });
function openPage(): HTMLElement {
  const page = render(<><a href="#form">Ask about a date</a><section id="form">The form</section></>);
  return page.getByText("Ask about a date");
}

describe("a place far down the same page", () => {
  it.each([
    ["below", 5_000, "instant by 4600"],
    ["above", -5_000, "instant by -4600"],
  ])("%s is come up to at once, and only the last half window glides", (_where, distance, near) => {
    openPage();
    away = distance;
    scrollToTarget("form");
    expect(moves).toEqual([near, "glide to it"]);
  });

  it("is reached the same way by a link, once the browser has followed it", async () => {
    const link = openPage();
    away = 5_000;
    fireEvent.click(link);
    // Not before: the browser notes where Back returns to as it follows the link.
    expect(moves).toEqual([]);
    await aFrame();
    expect(moves).toEqual(["instant by 4600", "glide to it"]);
  });

  it("is left to the browser when it is near, when a new tab was asked for, and when the page took the press", async () => {
    const link = openPage();
    away = 700;
    fireEvent.click(link);
    await aFrame();
    away = 5_000;
    fireEvent.click(link, { ctrlKey: true });
    await aFrame();
    away = 5_000;
    link.addEventListener("click", (event) => { event.preventDefault(); });
    fireEvent.click(link);
    await aFrame();
    expect(moves).toEqual([]);
  });
});
