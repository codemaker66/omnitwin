import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ESCAPE_ORDER,
  arrowHeldOnTheView,
  arrowKeyHeld,
  closeOpenLayers,
  hasPlannerKeyListener,
  lastInputWasKeys,
  registerEscapeLayer,
  registerKeyBindings,
  type EscapeLayerKind,
} from "../planner-keys.js";
import { setLayoutTimelineMutationLock } from "../layout-timeline-preview-lock.js";

// ---------------------------------------------------------------------------
// The planner's one keyboard owner (T-671, slice 5; spec 4.5 and 11).
//
// Every press is a real KeyboardEvent dispatched on the window or on a
// focused element, so the owner is tested as the browser drives it: one
// listener, exactly one thing done per key, Escape stepping back one layer.
// ---------------------------------------------------------------------------

const cleanups: (() => void)[] = [];

function track(cleanup: () => void): void {
  cleanups.push(cleanup);
}

function press(key: string, init: KeyboardEventInit & { readonly target?: EventTarget } = {}): KeyboardEvent {
  const { target, ...rest } = init;
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...rest });
  (target ?? window).dispatchEvent(event);
  return event;
}

function release(code: string): void {
  window.dispatchEvent(new KeyboardEvent("keyup", { code, key: code, bubbles: true }));
}

function layer(kind: EscapeLayerKind, open: () => boolean, onEscape: () => void, returnFocusTo?: () => HTMLElement | null): void {
  track(registerEscapeLayer({ kind, isOpen: open, escape: onEscape, returnFocusTo }));
}

beforeEach(() => {
  document.body.innerHTML = "";
});

afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
  setLayoutTimelineMutationLock(false);
});

describe("the Escape order", () => {
  it("runs placing, popover, panel and selection in that order, one layer per press", () => {
    const steps: string[] = [];
    const open = new Set(["operation", "popover", "panel", "selection"]);
    // Registered in the reverse order, so the order is the kind's, not the registration's.
    for (const kind of ["selection", "panel", "popover", "operation"] as const) {
      layer(kind, () => open.has(kind), () => { steps.push(kind); open.delete(kind); });
    }

    for (let i = 0; i < 5; i += 1) press("Escape");

    expect(steps).toEqual(["operation", "popover", "panel", "selection"]);
  });

  it("puts a dialog that holds the keyboard above everything but a tooltip on screen", () => {
    expect(ESCAPE_ORDER.slice(0, 2)).toEqual(["tooltip", "modal"]);
    const steps: string[] = [];
    layer("operation", () => true, () => { steps.push("operation"); });
    layer("modal", () => true, () => { steps.push("modal"); });
    layer("tooltip", () => steps.length === 0, () => { steps.push("tooltip"); });
    press("Escape");
    press("Escape");
    expect(steps).toEqual(["tooltip", "modal"]);
  });

  it("skips layers with nothing open and claims the key only when something stepped back", () => {
    const onEscape = vi.fn();
    layer("selection", () => false, onEscape);
    const event = press("Escape");
    expect(onEscape).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);

    layer("panel", () => true, () => undefined);
    expect(press("Escape").defaultPrevented).toBe(true);
  });

  it("prefers the most recently opened layer of the same kind", () => {
    const steps: string[] = [];
    layer("panel", () => true, () => { steps.push("first"); });
    layer("panel", () => true, () => { steps.push("second"); });
    press("Escape");
    expect(steps).toEqual(["second"]);
  });

  it("returns focus to the key that opened a panel", () => {
    const trigger = document.createElement("button");
    const field = document.createElement("input");
    document.body.append(trigger, field);
    field.focus();
    layer("panel", () => true, () => { field.remove(); }, () => trigger);

    press("Escape", { target: field });

    expect(document.activeElement).toBe(trigger);
  });

  it("knows Escape by its code alone, as some keyboards and synthetic events send it", () => {
    const onEscape = vi.fn();
    layer("selection", () => true, onEscape);
    window.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", bubbles: true }));
    expect(onEscape).toHaveBeenCalledTimes(1);
  });

  it("does not step back on a held Escape's repeats, or while composing text", () => {
    const onEscape = vi.fn();
    layer("selection", () => true, onEscape);
    press("Escape", { repeat: true });
    press("Escape", { isComposing: true });
    expect(onEscape).not.toHaveBeenCalled();
  });

  it("leaves Escape to an open native dialog, which closes on it by itself", () => {
    const onEscape = vi.fn();
    layer("operation", () => true, onEscape);
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    const button = document.createElement("button");
    dialog.append(button);
    document.body.append(dialog);
    const event = press("Escape", { target: button });
    expect(onEscape).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(false);
  });

  it("leaves a press something else already claimed", () => {
    const onEscape = vi.fn();
    layer("selection", () => true, onEscape);
    const field = document.createElement("input");
    document.body.append(field);
    field.addEventListener("keydown", (event) => { event.preventDefault(); });
    press("Escape", { target: field });
    expect(onEscape).not.toHaveBeenCalled();
  });
});

describe("the keymap", () => {
  it("matches modifiers exactly: M is not Shift M, and Ctrl and Cmd are one", () => {
    const measure = vi.fn();
    const sound = vi.fn();
    const undo = vi.fn();
    track(registerKeyBindings([
      { keys: [{ code: "KeyM" }], run: measure },
      { keys: [{ code: "KeyM", shift: true }], run: sound },
      { keys: [{ code: "KeyZ", mod: true }], run: undo },
    ]));

    press("M", { code: "KeyM", shiftKey: true });
    expect(sound).toHaveBeenCalledTimes(1);
    expect(measure).not.toHaveBeenCalled();

    press("m", { code: "KeyM" });
    expect(measure).toHaveBeenCalledTimes(1);

    press("m", { code: "KeyM", ctrlKey: true });
    press("m", { code: "KeyM", altKey: true });
    expect(measure).toHaveBeenCalledTimes(1);

    press("z", { code: "KeyZ", metaKey: true });
    press("z", { code: "KeyZ", ctrlKey: true });
    press("z", { code: "KeyZ" });
    expect(undo).toHaveBeenCalledTimes(2);
  });

  it("does one thing per key: the higher priority wins, and a binding may decline", () => {
    const steps: string[] = [];
    let placing = true;
    track(registerKeyBindings([
      { keys: [{ code: "KeyQ" }], run: () => { steps.push("selection"); }, priority: 10 },
      { keys: [{ code: "KeyQ" }], run: () => { steps.push("placing"); }, priority: 20, when: () => placing },
    ]));
    press("q", { code: "KeyQ" });
    placing = false;
    press("q", { code: "KeyQ" });
    expect(steps).toEqual(["placing", "selection"]);

    const declined = vi.fn((): false => false);
    const next = vi.fn();
    track(registerKeyBindings([
      { keys: [{ code: "KeyC" }], run: next, priority: 1 },
      { keys: [{ code: "KeyC" }], run: declined, priority: 2 },
    ]));
    press("c", { code: "KeyC" });
    expect(declined).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("leaves letters to text fields, arrows to sliders, and Space and Enter to buttons", () => {
    const letter = vi.fn();
    const arrow = vi.fn();
    const space = vi.fn();
    track(registerKeyBindings([
      { keys: [{ code: "KeyD" }], run: letter },
      { keys: [{ code: "ArrowUp", shift: "any", alt: "any" }], run: arrow, repeat: true },
      { keys: [{ code: "Space" }], run: space },
    ]));
    const text = document.createElement("input");
    const slider = document.createElement("div");
    slider.setAttribute("role", "slider");
    slider.tabIndex = 0;
    const range = document.createElement("input");
    range.type = "range";
    const button = document.createElement("button");
    document.body.append(text, slider, range, button);

    press("d", { code: "KeyD", target: text });
    press("ArrowUp", { code: "ArrowUp", target: slider });
    press("ArrowUp", { code: "ArrowUp", target: range });
    press(" ", { code: "Space", target: button });
    expect(letter).not.toHaveBeenCalled();
    expect(arrow).not.toHaveBeenCalled();
    expect(space).not.toHaveBeenCalled();

    // A button keeps no claim on letters or arrows: after a click on the dock
    // the room still answers them (F-21).
    press("d", { code: "KeyD", target: button });
    press("ArrowUp", { code: "ArrowUp", target: button });
    expect(letter).toHaveBeenCalledTimes(1);
    expect(arrow).toHaveBeenCalledTimes(1);
  });

  it("gives the arrows back to the room after a toolbar key is pressed with the pointer, not after Tab", () => {
    const arrow = vi.fn();
    track(registerKeyBindings([{ keys: [{ code: "ArrowLeft" }], run: arrow }]));
    const toolbar = document.createElement("div");
    toolbar.setAttribute("role", "toolbar");
    const key = document.createElement("button");
    const icon = document.createElement("span");
    key.append(icon);
    toolbar.append(key);
    document.body.append(toolbar);

    press("ArrowLeft", { code: "ArrowLeft", target: key });
    expect(arrow).not.toHaveBeenCalled();

    icon.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    press("ArrowLeft", { code: "ArrowLeft", target: key });
    expect(arrow).toHaveBeenCalledTimes(1);

    press("Tab", { code: "Tab" });
    press("ArrowLeft", { code: "ArrowLeft", target: key });
    expect(arrow).toHaveBeenCalledTimes(1);
  });

  it("ignores a held key's repeats unless the binding asks for them", () => {
    const toggle = vi.fn();
    const nudge = vi.fn();
    track(registerKeyBindings([
      { keys: [{ code: "KeyX" }], run: toggle },
      { keys: [{ code: "ArrowLeft" }], run: nudge, repeat: true },
    ]));
    press("x", { code: "KeyX", repeat: true });
    press("ArrowLeft", { code: "ArrowLeft", repeat: true });
    expect(toggle).not.toHaveBeenCalled();
    expect(nudge).toHaveBeenCalledTimes(1);
  });

  it("stands aside while a dialog holds the keyboard, except for the dialog's own keys", () => {
    const shortcut = vi.fn();
    const dialogKey = vi.fn();
    track(registerKeyBindings([
      { keys: [{ code: "KeyG" }], run: shortcut },
      { keys: [{ code: "Enter" }], run: dialogKey, duringModal: true },
    ]));
    layer("modal", () => true, () => undefined);
    press("g", { code: "KeyG" });
    press("Enter", { code: "Enter" });
    expect(shortcut).not.toHaveBeenCalled();
    expect(dialogKey).toHaveBeenCalledTimes(1);
  });

  it("swallows a change to the layout while an act's layout is previewed", () => {
    const remove = vi.fn();
    track(registerKeyBindings([{ keys: [{ code: "Delete" }], run: remove, mutates: true }]));
    setLayoutTimelineMutationLock(true);
    const event = press("Delete", { code: "Delete" });
    expect(remove).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it("matches symbols by the character, whatever Shift it took to type", () => {
    const more = vi.fn();
    track(registerKeyBindings([{ keys: [{ key: "+" }, { key: "=" }], run: more }]));
    press("+", { code: "Equal", shiftKey: true });
    press("=", { code: "Equal" });
    expect(more).toHaveBeenCalledTimes(2);
  });

  it("lets held keys go on keyup and when the window loses focus", () => {
    const held = new Set<string>();
    track(registerKeyBindings([{
      keys: [{ code: "ArrowLeft" }, { code: "ArrowRight" }, { key: "w" }, { key: "W" }],
      run: (event) => { held.add(event.code === "" ? event.key.toLowerCase() : event.code); },
      release: (event) => {
        if (event === null) held.clear();
        else held.delete(event.code === "" ? event.key.toLowerCase() : event.code);
      },
      repeat: true,
    }]));
    press("ArrowLeft", { code: "ArrowLeft" });
    press("ArrowRight", { code: "ArrowRight" });
    press("W", { shiftKey: true });
    release("ArrowLeft");
    // Shift let go before the key: the keyup reads "w", and still lets go of it.
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "w", bubbles: true }));
    expect([...held]).toEqual(["ArrowRight"]);
    window.dispatchEvent(new Event("blur"));
    expect(held.size).toBe(0);
  });

  it("knows whether the last input was a key or the pointer, so motion can answer keys at once", () => {
    track(registerKeyBindings([{ keys: [{ code: "KeyX" }], run: () => undefined }]));
    expect(lastInputWasKeys()).toBe(false);
    press("x", { code: "KeyX" });
    expect(lastInputWasKeys()).toBe(true);
    window.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(lastInputWasKeys()).toBe(false);
    // A key another widget claimed is still a key press.
    const claimed = new KeyboardEvent("keydown", { key: "ArrowUp", code: "ArrowUp", bubbles: true, cancelable: true });
    claimed.preventDefault();
    window.dispatchEvent(claimed);
    expect(lastInputWasKeys()).toBe(true);
  });

  it("listens only while something is registered", () => {
    expect(hasPlannerKeyListener()).toBe(false);
    const stop = registerKeyBindings([{ keys: [{ code: "KeyX" }], run: () => undefined }]);
    expect(hasPlannerKeyListener()).toBe(true);
    stop();
    expect(hasPlannerKeyListener()).toBe(false);
  });
});

// T-806: an arrow key held down is a hand on the view only where it went to the
// view. Each held arrow records whether its keydown's target owned the arrows
// (focusOwnsArrows), decided at each keydown that reaches the page, so a pan or
// a nudge counts and a caret, a slider or a menu does not. CameraRig reads
// arrowHeldOnTheView when a room's capture fails; arrowKeyHeld is any arrow held.
describe("the arrows held down", () => {
  function down(code: string, init: KeyboardEventInit = {}, target: EventTarget = window): void {
    target.dispatchEvent(new KeyboardEvent("keydown", { code, key: code, bubbles: true, cancelable: true, ...init }));
  }

  function up(code: string, init: KeyboardEventInit = {}, target: EventTarget = window): void {
    target.dispatchEvent(new KeyboardEvent("keyup", { code, key: code, bubbles: true, ...init }));
  }

  /** Something registered, so the owner listens. */
  function listen(): void {
    track(registerKeyBindings([{ keys: [{ code: "KeyX" }], run: () => undefined }]));
  }

  it("counts an arrow from its keydown to its keyup, and no other key", () => {
    listen();
    expect(arrowKeyHeld()).toBe(false);
    down("KeyA");
    expect(arrowKeyHeld(), "a letter is no arrow").toBe(false);
    down("ArrowLeft");
    down("ArrowUp");
    expect(arrowHeldOnTheView(), "the room received them: on the view").toBe(true);
    up("ArrowLeft");
    expect(arrowKeyHeld(), "ArrowUp is still down").toBe(true);
    up("ArrowUp");
    expect(arrowKeyHeld()).toBe(false);
    expect(arrowHeldOnTheView()).toBe(false);
  });

  it("keeps an arrow a focused field claims, the field's and not the view's, and hears its keyup though the field stops it", () => {
    listen();
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    field.addEventListener("keydown", (event) => { event.preventDefault(); event.stopPropagation(); });
    field.addEventListener("keyup", (event) => { event.stopPropagation(); });
    down("ArrowRight", {}, field);
    expect(arrowKeyHeld(), "the caret's arrow is held").toBe(true);
    expect(arrowHeldOnTheView(), "but the field owns it: not on the view").toBe(false);
    up("ArrowRight", {}, field);
    expect(arrowKeyHeld(), "the keyup the field stopped still lets it go").toBe(false);
  });

  it("leaves an arrow held in a field the field's when focus moves, until a keydown of it reaches the room", () => {
    listen();
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    down("ArrowLeft", {}, field);
    expect(arrowHeldOnTheView(), "a caret's arrow").toBe(false);
    field.blur();
    expect(arrowHeldOnTheView(), "focus left the field, but no keydown has reached the room").toBe(false);
    down("ArrowLeft", { repeat: true });
    expect(arrowHeldOnTheView(), "its next keydown, an auto-repeat, reaches the room: on the view").toBe(true);
    down("ArrowLeft", { repeat: true }, field);
    expect(arrowHeldOnTheView(), "and back to the field's when a keydown of it reaches a field again").toBe(false);
  });

  it("lets go of every arrow when the window loses focus", () => {
    listen();
    down("ArrowLeft");
    down("ArrowDown");
    window.dispatchEvent(new Event("blur"));
    expect(arrowKeyHeld()).toBe(false);
  });

  it("lets go of every arrow on Command's keyup: macOS sends no keyup for a key let go under Command", () => {
    listen();
    down("MetaLeft", { key: "Meta", metaKey: true });
    down("ArrowLeft", { metaKey: true });
    up("MetaLeft", { key: "Meta" });
    expect(arrowKeyHeld(), "Command, then the arrow").toBe(false);
    down("ArrowRight");
    down("MetaRight", { key: "Meta", metaKey: true });
    up("MetaRight", { key: "Meta" });
    expect(arrowKeyHeld(), "the arrow, then Command").toBe(false);
  });

  it("forgets the arrows when the listener goes, and hears none until it listens again", () => {
    const stop = registerKeyBindings([{ keys: [{ code: "KeyX" }], run: () => undefined }]);
    track(stop);
    down("ArrowDown");
    expect(arrowKeyHeld()).toBe(true);
    stop();
    expect(hasPlannerKeyListener()).toBe(false);
    expect(arrowKeyHeld(), "nothing listens, nothing is held").toBe(false);
    down("ArrowLeft");
    expect(arrowKeyHeld(), "an arrow pressed while nothing listens is not heard").toBe(false);
    listen();
    expect(arrowKeyHeld(), "nor kept once something listens again").toBe(false);
  });

  it("leaves out an arrow on a select or a date or time picker: its own popup may take the keyup", () => {
    listen();
    const fields: HTMLElement[] = [document.createElement("select")];
    for (const type of ["date", "datetime-local", "month", "time", "week"]) {
      const picker = document.createElement("input");
      picker.type = type;
      fields.push(picker);
    }
    for (const field of fields) {
      document.body.append(field);
      down("ArrowDown", {}, field);
      expect(arrowKeyHeld(), `${field.tagName.toLowerCase()} ${field.getAttribute("type") ?? ""}`).toBe(false);
    }
    const text = document.createElement("input");
    document.body.append(text);
    down("ArrowDown", {}, text);
    expect(arrowKeyHeld(), "a caret's arrow is held").toBe(true);
    expect(arrowHeldOnTheView(), "but not on the view").toBe(false);
  });

  it("keeps a colour field's arrow, on the view: no arrow opens its picker, and the room receives its arrows", () => {
    listen();
    const colour = document.createElement("input");
    colour.type = "color";
    document.body.append(colour);
    down("ArrowRight", {}, colour);
    expect(arrowKeyHeld(), "held").toBe(true);
    expect(arrowHeldOnTheView(), "and on the view: the colour field does not own the arrows").toBe(true);
  });

  it("lets every arrow go on a press that opens a select's or a picker's own popup: no keyup may reach the page after it", () => {
    listen();
    const date = document.createElement("input");
    date.type = "date";
    for (const field of [document.createElement("select"), date]) {
      document.body.append(field);
      down("ArrowRight");
      expect(arrowHeldOnTheView(), "a nudge's arrow, on the view").toBe(true);
      field.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      expect(arrowKeyHeld(), `the ${field.tagName.toLowerCase()}'s popup took the keys: nothing is held`).toBe(false);
      expect(arrowHeldOnTheView()).toBe(false);
    }
  });

  it("lets every arrow go when any key reaches a select or a picker: F4, Alt with an arrow, Space and Enter open its popup from the keys", () => {
    listen();
    const fields: HTMLElement[] = [document.createElement("select")];
    for (const type of ["date", "datetime-local", "month", "time", "week"]) {
      const picker = document.createElement("input");
      picker.type = type;
      fields.push(picker);
    }
    const keys: readonly (readonly [string, string])[] = [["F4", "F4"], ["AltLeft", "Alt"], ["Space", " "], ["Enter", "Enter"], ["ArrowDown", "ArrowDown"]];
    for (const field of fields) {
      document.body.append(field);
      for (const [code, key] of keys) {
        down("ArrowRight");
        expect(arrowHeldOnTheView(), "a pan's arrow, on the view").toBe(true);
        down(code, { key }, field);
        expect(arrowKeyHeld(), `${code} on the ${field.tagName.toLowerCase()} ${field.getAttribute("type") ?? ""}: nothing is held`).toBe(false);
      }
    }
  });

  it("lets every arrow go on a press on a label for a select or a picker: the sun dial's date chip opens its picker from its label", () => {
    listen();
    const around = document.createElement("label");
    const chip = document.createElement("span");
    const date = document.createElement("input");
    date.type = "date";
    around.append(chip, date);
    const select = document.createElement("select");
    select.id = "t806-room-choice";
    const pointing = document.createElement("label");
    pointing.htmlFor = "t806-room-choice";
    document.body.append(around, select, pointing);
    for (const [what, pressed] of [["the chip, inside a label around a date field", chip], ["a label for a select", pointing]] as const) {
      down("ArrowRight");
      expect(arrowHeldOnTheView(), "a pan's arrow, on the view").toBe(true);
      pressed.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      expect(arrowKeyHeld(), `a press on ${what}: nothing is held`).toBe(false);
    }
    const plain = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    plain.append(box);
    document.body.append(plain);
    down("ArrowRight");
    plain.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(arrowHeldOnTheView(), "a label for a checkbox opens no popup: the arrow stays on the view").toBe(true);
  });

  it("lets every arrow go on the click that opens a label's picker: an auto-repeat between the press and the click is let go too", () => {
    listen();
    const around = document.createElement("label");
    const chip = document.createElement("span");
    const date = document.createElement("input");
    date.type = "date";
    around.append(chip, date);
    document.body.append(around);
    down("ArrowRight");
    chip.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    expect(arrowKeyHeld(), "the press let it go").toBe(false);
    down("ArrowRight", { repeat: true });
    expect(arrowHeldOnTheView(), "its auto-repeat, before the click, records it again").toBe(true);
    chip.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(arrowKeyHeld(), "the click that opens the picker lets it go").toBe(false);
    const plain = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    plain.append(box);
    document.body.append(plain);
    down("ArrowRight", { repeat: true });
    plain.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(arrowHeldOnTheView(), "a click on a checkbox's label opens no popup: the arrow stays").toBe(true);
  });

  it("counts an arrow that went to the view whatever else is held, and only while it is", () => {
    listen();
    down("ArrowLeft");
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    down("ArrowUp", {}, field);
    expect(arrowHeldOnTheView(), "ArrowLeft went to the view; ArrowUp is the caret's").toBe(true);
    up("ArrowLeft");
    expect(arrowHeldOnTheView(), "only the caret's arrow is left").toBe(false);
    expect(arrowKeyHeld(), "which is still held").toBe(true);
  });

  it("passes over a key event that carries no key or code, as Chrome's autofill sends: nothing throws, nothing is held", () => {
    listen();
    // A binding let go by the key's name, as Walk's are: its release reads the keyup's key.
    track(registerKeyBindings([{ keys: [{ key: "w" }], run: () => undefined, release: () => undefined, repeat: true }]));
    const errors: unknown[] = [];
    const heard = (event: ErrorEvent): void => { errors.push(event.error); };
    window.addEventListener("error", heard);
    try {
      const field = document.createElement("input");
      document.body.append(field);
      expect(() => {
        field.dispatchEvent(new Event("keydown", { bubbles: true }));
        field.dispatchEvent(new Event("keyup", { bubbles: true }));
      }).not.toThrow();
      expect(errors, "no listener threw").toEqual([]);
      expect(arrowKeyHeld()).toBe(false);
    } finally {
      window.removeEventListener("error", heard);
    }
  });
});

// T-680: chrome the person cleared away comes back on the last rung, so every
// layer they can see (a dialog, an operation, a popover, a panel, the
// selection) steps back first.
describe("the chrome rung", () => {
  it("is the last rung of the ladder", () => {
    expect(ESCAPE_ORDER[ESCAPE_ORDER.length - 1]).toBe("chrome");
  });

  it("chrome steps back only after selection", () => {
    const steps: string[] = [];
    const open = new Set(["selection", "chrome"]);
    // Registered first, so the order is the kind's, not the registration's.
    layer("chrome", () => open.has("chrome"), () => { steps.push("chrome"); open.delete("chrome"); });
    layer("selection", () => open.has("selection"), () => { steps.push("selection"); open.delete("selection"); });

    press("Escape");
    expect(steps).toEqual(["selection"]);
    press("Escape");
    expect(steps).toEqual(["selection", "chrome"]);
  });

  it("closeOpenLayers closes popovers and panels only", () => {
    const closed: string[] = [];
    for (const kind of ["modal", "operation", "popover", "panel", "selection", "chrome"] as const) {
      layer(kind, () => !closed.includes(kind), () => { closed.push(kind); });
    }

    expect(closeOpenLayers(["popover", "panel"])).toBe(2);
    expect(closed).toEqual(["popover", "panel"]);
    expect(closeOpenLayers(["popover", "panel"])).toBe(0);
  });

  it("closeOpenLayers gives no focus back", () => {
    const trigger = document.createElement("button");
    const field = document.createElement("input");
    document.body.append(trigger, field);
    field.focus();
    layer("panel", () => true, () => undefined, () => trigger);

    closeOpenLayers(["panel"]);

    expect(document.activeElement).toBe(field);
  });

  // Review finding, 28 Oct: a popover inside a unit folded by the keyboard
  // stayed open, hidden, and took the person's next Esc.
  it("passes by a layer whose element is hidden, and reaches it again once it shows", () => {
    const steps: string[] = [];
    const bar = document.createElement("div");
    document.body.append(bar);
    track(registerEscapeLayer({ kind: "popover", isOpen: () => true, escape: () => { steps.push("popover"); }, element: () => bar }));
    layer("selection", () => true, () => { steps.push("selection"); });

    bar.style.visibility = "hidden";
    press("Escape");
    expect(steps).toEqual(["selection"]);
    expect(closeOpenLayers(["popover"])).toBe(0);

    bar.style.visibility = "visible";
    press("Escape");
    expect(steps).toEqual(["selection", "popover"]);
  });
});
