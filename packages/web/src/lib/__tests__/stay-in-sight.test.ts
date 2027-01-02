import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { focusInSight } from "../stay-in-sight.js";

// ---------------------------------------------------------------------------
// A button that is given the keyboard stays in sight while the page still
// glides from before. Where the page comes to rest is a browser's to show
// (e2e/guest-numbers.spec.ts): here, when it is brought back and when not.
// ---------------------------------------------------------------------------

let shown: { readonly what: Element; readonly how: unknown }[];

function button(name: string): HTMLButtonElement {
  const made = document.createElement("button");
  made.textContent = name;
  document.body.append(made);
  return made;
}
/** The page moves by itself. */
const moves = (): void => { document.dispatchEvent(new Event("scroll", { bubbles: true })); };
/** So many drawings of the page, before each of which it may move. */
const drawn = (times: number, before: () => void = () => undefined): void => {
  for (let at = 0; at < times; at += 1) { before(); vi.advanceTimersToNextFrame(); }
};

beforeEach(() => {
  shown = [];
  vi.useFakeTimers();
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element, how) { shown.push({ what: this, how }); });
});
afterEach(() => {
  // What was still watched ends before the next case.
  vi.runAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

describe("focusInSight", () => {
  it("gives it the keyboard and brings it into sight at once, without a glide of its own", () => {
    const save = button("Save");
    const focus = vi.spyOn(save, "focus");
    focusInSight(save);
    expect(document.activeElement).toBe(save);
    expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true });
    expect(shown).toEqual([{ what: save, how: { block: "nearest", inline: "nearest", behavior: "instant" } }]);
  });

  it("brings it back whenever the page still moves", () => {
    const save = button("Save");
    focusInSight(save);
    moves();
    moves();
    expect(shown.map((one) => one.what)).toEqual([save, save, save]);
  });

  it("brings it back when a panel within the page moves", () => {
    const panel = document.createElement("div"), save = button("Save");
    document.body.append(panel);
    panel.append(save);
    focusInSight(save);
    // As a browser tells it: to the panel, and to nobody above it.
    panel.dispatchEvent(new Event("scroll"));
    expect(shown).toHaveLength(2);
  });

  it.each(["wheel", "touchstart", "pointerdown", "keydown"])("leaves the page to a person from their first %s on", (kind) => {
    focusInSight(button("Save"));
    document.body.dispatchEvent(new Event(kind, { bubbles: true }));
    moves();
    expect(shown).toHaveLength(1);
  });

  it("leaves the page alone once it has stood still for a few drawings, whoever moves it then", () => {
    focusInSight(button("Save"));
    drawn(6);
    // By a screen reader, a voice or a script: none of them is seen to touch the page.
    moves();
    expect(shown).toHaveLength(1);
  });

  it("counts the drawings anew whenever the page has moved", () => {
    focusInSight(button("Save"));
    drawn(5);
    moves();
    drawn(5);
    moves();
    expect(shown).toHaveLength(3);
    drawn(6);
    moves();
    expect(shown).toHaveLength(3);
  });

  it("leaves a page that never stands still alone after a second", () => {
    focusInSight(button("Save"));
    const began = performance.now();
    while (performance.now() - began < 980) drawn(1, moves);
    const kept = shown.length;
    expect(kept).toBeGreaterThan(50);
    vi.advanceTimersByTime(40);
    moves();
    const after = shown.length;
    expect(after).toBeLessThanOrEqual(kept + 1);
    drawn(3, moves);
    expect(shown).toHaveLength(after);
  });

  it("lets go for good once the keyboard has gone on to something else", () => {
    const save = button("Save");
    focusInSight(save);
    button("Next").focus();
    moves();
    save.focus();
    moves();
    expect(shown).toHaveLength(1);
  });
});
