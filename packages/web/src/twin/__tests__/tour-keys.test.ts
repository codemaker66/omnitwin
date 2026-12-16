import { afterEach, describe, expect, it } from "vitest";
import { pressBelongsElsewhere } from "../tour-keys.js";

// -----------------------------------------------------------------------------
// tour-keys — the one rule the tour's window key listeners share: which
// presses are the tour's to act on, and which belong to the browser, to a
// control that has used them, to a control that takes its own keys, or to a
// dialog. Each case is a press as a visitor makes it, dispatched where the
// browser would aim it.
// -----------------------------------------------------------------------------

afterEach(() => {
  document.body.replaceChildren();
});

/** A key press aimed at `target`, read by the rule as the window hears it. */
function pressAt(target: EventTarget, init: KeyboardEventInit): boolean {
  const verdicts: boolean[] = [];
  const hear = (event: Event): void => {
    if (event instanceof KeyboardEvent) verdicts.push(pressBelongsElsewhere(event));
  };
  window.addEventListener("keydown", hear);
  target.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  window.removeEventListener("keydown", hear);
  const [verdict] = verdicts;
  if (verdict === undefined) throw new Error("the window never heard the press");
  return verdict;
}

function append<K extends keyof HTMLElementTagNameMap>(tag: K, parent: Element = document.body): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  parent.appendChild(element);
  return element;
}

describe("a press the tour may act on", () => {
  it("is a plain or shifted key with nothing else holding it", () => {
    expect(pressAt(window, { key: "w" })).toBe(false);
    expect(pressAt(window, { key: "ArrowRight" })).toBe(false);
    // Shift types + and capitals: the tour keeps it.
    expect(pressAt(window, { key: "+", shiftKey: true })).toBe(false);
    expect(pressAt(window, { key: "D", shiftKey: true })).toBe(false);
  });

  it("includes one made on a plain button outside any dialog", () => {
    const button = append("button");
    button.focus();
    expect(pressAt(button, { key: "q" })).toBe(false);
  });
});

describe("a press that belongs elsewhere", () => {
  it.each([
    ["Ctrl", { ctrlKey: true }],
    ["Cmd", { metaKey: true }],
    ["Alt", { altKey: true }],
  ] as const)("is any key held with %s: the browser's shortcut", (_name, modifier) => {
    expect(pressAt(window, { key: "=", ...modifier })).toBe(true);
    expect(pressAt(window, { key: "d", ...modifier })).toBe(true);
    expect(pressAt(window, { key: "ArrowLeft", ...modifier })).toBe(true);
  });

  it("is one a control has already used", () => {
    const radio = append("button");
    radio.addEventListener("keydown", (event) => {
      event.preventDefault();
    });
    radio.focus();
    expect(pressAt(radio, { key: "ArrowRight" })).toBe(true);
  });

  it("is one made in a select, a field, a text area or an editable region", () => {
    const select = append("select");
    select.focus();
    expect(pressAt(select, { key: "ArrowDown" })).toBe(true);
    expect(pressAt(select, { key: "w" })).toBe(true);

    const input = append("input");
    expect(pressAt(input, { key: "s" })).toBe(true);
    const area = append("textarea");
    expect(pressAt(area, { key: "a" })).toBe(true);
    const editable = append("div");
    editable.contentEditable = "true";
    expect(pressAt(editable, { key: "d" })).toBe(true);
  });

  it("is one sent to the window while focus sits in a select", () => {
    const select = append("select");
    select.focus();
    expect(document.activeElement).toBe(select);
    expect(pressAt(window, { key: "ArrowUp" })).toBe(true);
  });

  it("is one made anywhere inside a dialog, modal or not", () => {
    const dialog = append("div");
    dialog.setAttribute("role", "dialog");
    const close = append("button", dialog);
    expect(pressAt(close, { key: "ArrowDown" })).toBe(true);
    expect(pressAt(dialog, { key: "r" })).toBe(true);
  });

  it("is any press while a modal dialog is open, wherever focus has fallen", () => {
    const dialog = append("div");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    expect(document.activeElement).toBe(document.body);
    expect(pressAt(window, { key: "w" })).toBe(true);
    dialog.remove();
    expect(pressAt(window, { key: "w" })).toBe(false);
  });
});
