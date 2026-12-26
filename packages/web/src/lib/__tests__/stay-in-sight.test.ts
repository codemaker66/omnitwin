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

  it("leaves the page alone after a second", () => {
    focusInSight(button("Save"));
    vi.advanceTimersByTime(999);
    moves();
    expect(shown).toHaveLength(2);
    vi.advanceTimersByTime(1);
    moves();
    expect(shown).toHaveLength(2);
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
