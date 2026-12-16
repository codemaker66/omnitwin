import { Component, type ReactNode } from "react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MarkupPersistence } from "../MarkupPersistence.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { serializePlannerMarkup, useMarkupStore, type MarkupStroke } from "../../stores/markup-store.js";

// ---------------------------------------------------------------------------
// The drawn notes are kept on this device as a convenience. A browser that
// refuses the site its storage (site data blocked: even reading it throws) or
// whose storage is full used to take the whole planner to its error screen as
// soon as a layout opened. Now the layout opens, with no drawing kept, and
// what is drawn stays on the page.
// ---------------------------------------------------------------------------

const LAYOUT = "4f1d2c3b-0a9e-4b8c-9d7f-6e5a4b3c2d1e";
const KEY = `venviewer:planner-markup:v1:${LAYOUT}`;

const KEPT_STROKE: MarkupStroke = {
  id: "markup-1",
  color: "gold",
  width: 0.034,
  points: [{ x: 0, z: 0 }, { x: 2, z: 1 }],
  createdAtMs: 1,
};

class Boundary extends Component<{ readonly children: ReactNode }, { readonly error: unknown }> {
  override state: { readonly error: unknown } = { error: null };
  static getDerivedStateFromError(error: unknown): { readonly error: unknown } {
    return { error };
  }
  override render(): ReactNode {
    return this.state.error === null ? this.props.children : <p role="alert">The planner fell over</p>;
  }
}

/** A storage the test controls: its reads, its writes, and what each refuses. */
interface FakeStorage {
  readonly storage: Storage;
  readonly writes: string[];
  /** What it holds, by key. */
  readonly kept: Map<string, string>;
  /** How many more writes it takes before it is full; unlimited unless set. */
  writesLeft: number;
}

function fakeStorage(options: { readonly refuseRead?: boolean; readonly refuseWrite?: boolean; readonly kept?: string }): FakeStorage {
  const writes: string[] = [];
  const kept = new Map<string, string>(options.kept === undefined ? [] : [[KEY, options.kept]]);
  const fake: FakeStorage = {
    storage: {
      get length() { return kept.size; },
      clear: () => { kept.clear(); },
      key: () => null,
      getItem: (key) => {
        if (options.refuseRead === true) throw new DOMException("The operation is insecure.", "SecurityError");
        return kept.get(key) ?? null;
      },
      setItem: (key, value) => {
        if (options.refuseWrite === true || fake.writesLeft <= 0) throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        fake.writesLeft -= 1;
        writes.push(key);
        kept.set(key, value);
      },
      removeItem: (key) => { kept.delete(key); },
    },
    writes,
    kept,
    writesLeft: Number.POSITIVE_INFINITY,
  };
  return fake;
}

const realStorage = Object.getOwnPropertyDescriptor(window, "localStorage");

function installStorage(storage: Storage): void {
  Object.defineProperty(window, "localStorage", { configurable: true, value: storage });
}

/** A browser with site data blocked: asking for its storage at all throws. */
function blockSiteData(): void {
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    get: () => { throw new DOMException("The operation is insecure.", "SecurityError"); },
  });
}

function restoreStorage(): void {
  if (realStorage === undefined) Reflect.deleteProperty(window, "localStorage");
  else Object.defineProperty(window, "localStorage", realStorage);
}

function draw(): void {
  act(() => {
    const markup = useMarkupStore.getState();
    markup.setActive(true);
    markup.beginStroke({ x: 0, z: 0 });
    markup.appendPoint({ x: 1, z: 0.5 });
    markup.appendPoint({ x: 2, z: 1 });
    markup.commitStroke();
  });
}

function openLayout(): void {
  render(<Boundary><MarkupPersistence /></Boundary>);
}

/**
 * The test runner starts its browser with error capturing off. An error thrown
 * in an effect then escapes the guard React reports it through, before React
 * can hand it to the boundary, and leaves React mid-commit: every later case
 * in the file would fail for that one. A browser captures it, so it is
 * captured here too, and code that throws fails only its own case.
 */
function captureErrorsAsABrowserDoes(): () => void {
  const happyDom: unknown = Reflect.get(window, "happyDOM");
  const settings: unknown = typeof happyDom === "object" && happyDom !== null ? Reflect.get(happyDom, "settings") : null;
  if (typeof settings !== "object" || settings === null) return () => undefined;
  const before: unknown = Reflect.get(settings, "disableErrorCapturing");
  Reflect.set(settings, "disableErrorCapturing", false);
  return () => { Reflect.set(settings, "disableErrorCapturing", before); };
}

let stopCapturing: () => void = () => undefined;

beforeEach(() => {
  stopCapturing = captureErrorsAsABrowserDoes();
  useEditorStore.setState({ configId: LAYOUT });
  // A drawing from the layout open before: it must not follow into this one.
  useMarkupStore.getState().loadStrokes([{ ...KEPT_STROKE, id: "markup-9" }]);
});

// The browser's own storage goes back first, whatever the case left behind.
afterEach(() => {
  try {
    restoreStorage();
    cleanup();
  } finally {
    restoreStorage();
    stopCapturing();
    // What this tab holds outlives a case: each case starts with none.
    useMarkupStore.setState({ unkeptDrawings: new Map<string, readonly MarkupStroke[]>(), keptOnDevice: true });
    useMarkupStore.getState().loadStrokes([]);
    useMarkupStore.getState().setActive(false);
    useEditorStore.setState({ configId: null });
  }
});

describe("the drawn notes on a browser whose storage is refused or full", () => {
  it("opens the layout where site data is blocked, with no drawing kept, and keeps what is drawn on the page", () => {
    blockSiteData();
    openLayout();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useMarkupStore.getState().strokes).toEqual([]);

    draw();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useMarkupStore.getState().strokes).toHaveLength(1);
  });

  it("opens the layout where reading the storage is refused, and never writes over the drawing it could not read", () => {
    const refusing = fakeStorage({ refuseRead: true, kept: serializePlannerMarkup([KEPT_STROKE]) });
    installStorage(refusing.storage);
    openLayout();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useMarkupStore.getState().strokes).toEqual([]);

    draw();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useMarkupStore.getState().strokes).toHaveLength(1);
    expect(refusing.writes).toEqual([]);
  });

  it("keeps drawing on the page when the storage is full", () => {
    installStorage(fakeStorage({ refuseWrite: true, kept: serializePlannerMarkup([KEPT_STROKE]) }).storage);
    openLayout();
    expect(screen.queryByRole("alert")).toBeNull();
    // What was kept still opens with the layout.
    expect(useMarkupStore.getState().strokes.map((stroke) => stroke.id)).toEqual(["markup-1"]);

    draw();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(useMarkupStore.getState().strokes).toHaveLength(2);
  });

  it("still keeps the drawing on a device that allows it, and brings it back when the layout opens again", () => {
    const allowing = fakeStorage({});
    installStorage(allowing.storage);
    openLayout();
    draw();
    cleanup();
    useMarkupStore.getState().loadStrokes([]);

    openLayout();
    expect(useMarkupStore.getState().strokes).toHaveLength(1);
    expect(allowing.writes.every((key) => key === KEY)).toBe(true);
  });
});

// As a layout opens, the page still holds what was drawn before it (the last
// layout's drawing, or none). That used to be written under the opening
// layout first, and put right only by a second write: a storage that took the
// first and refused the second left the opening layout with the wrong drawing.
describe("the drawing kept for each layout is its own", () => {
  const OTHER = "9c8b7a65-4321-4fed-8cba-0123456789ab";
  const OTHER_KEY = `venviewer:planner-markup:v1:${OTHER}`;

  function strokeIds(): string[] {
    return useMarkupStore.getState().strokes.map((stroke) => stroke.id);
  }

  it("opening a layout never writes the drawing that was on the page before over the one kept", () => {
    const kept = serializePlannerMarkup([KEPT_STROKE]);
    const fake = fakeStorage({ kept });
    // Room for one more write, then the storage is full.
    fake.writesLeft = 1;
    installStorage(fake.storage);
    openLayout();
    expect(strokeIds()).toEqual(["markup-1"]);
    expect(fake.kept.get(KEY)).toBe(kept);
  });

  it("changing layout keeps each layout's own drawing, even when the storage fills as it changes", () => {
    const ours = serializePlannerMarkup([KEPT_STROKE]);
    const theirs = serializePlannerMarkup([{ ...KEPT_STROKE, id: "markup-5" }]);
    const fake = fakeStorage({ kept: ours });
    fake.kept.set(OTHER_KEY, theirs);
    installStorage(fake.storage);
    openLayout();
    expect(strokeIds()).toEqual(["markup-1"]);

    fake.writesLeft = 1;
    act(() => { useEditorStore.setState({ configId: OTHER }); });
    expect(strokeIds()).toEqual(["markup-5"]);
    expect(fake.kept.get(OTHER_KEY)).toBe(theirs);
    expect(fake.kept.get(KEY)).toBe(ours);
  });
});

// The 2D plan takes the 3D view off the page and puts it back, as does any
// other remount. What was drawn used to be read again from storage then: where
// storage is refused that was no drawing at all, and where it is full the last
// drawing it kept, so every stroke since was lost.
describe("what is drawn stays on the page through a remount", () => {
  const OTHER = "2e3f4a5b-6c7d-4e8f-9a0b-1c2d3e4f5a6b";

  function strokeIds(): string[] {
    return useMarkupStore.getState().strokes.map((stroke) => stroke.id);
  }

  /** As the 2D plan does: the 3D view leaves the page and comes back. */
  function toThePlanAndBack(): void {
    cleanup();
    openLayout();
  }

  it("keeps the drawing where site data is blocked, and says this tab holds it", () => {
    blockSiteData();
    openLayout();
    draw();
    toThePlanAndBack();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(strokeIds()).toEqual(["markup-1"]);
    expect(useMarkupStore.getState().keptOnDevice).toBe(false);
  });

  it("keeps the strokes drawn after the storage filled, over the older drawing it kept", () => {
    const fake = fakeStorage({ kept: serializePlannerMarkup([KEPT_STROKE]) });
    fake.writesLeft = 0;
    installStorage(fake.storage);
    openLayout();
    draw();
    expect(strokeIds()).toEqual(["markup-1", "markup-2"]);
    toThePlanAndBack();
    expect(strokeIds()).toEqual(["markup-1", "markup-2"]);
    expect(useMarkupStore.getState().keptOnDevice).toBe(false);
    // Once the storage takes it again, the device keeps it and says so.
    fake.writesLeft = Number.POSITIVE_INFINITY;
    draw();
    expect(useMarkupStore.getState().keptOnDevice).toBe(true);
    expect(fake.kept.get(KEY)).toBe(serializePlannerMarkup(useMarkupStore.getState().strokes));
  });

  it("says this tab holds the drawing as soon as the storage refuses it", () => {
    const fake = fakeStorage({ kept: serializePlannerMarkup([KEPT_STROKE]) });
    fake.writesLeft = 0;
    installStorage(fake.storage);
    openLayout();
    draw();
    expect(useMarkupStore.getState().keptOnDevice).toBe(false);
  });

  it("never shows one layout's drawing on another", () => {
    blockSiteData();
    openLayout();
    draw();
    act(() => { useEditorStore.setState({ configId: OTHER }); });
    expect(strokeIds()).toEqual([]);
    act(() => { useEditorStore.setState({ configId: LAYOUT }); });
    expect(strokeIds()).toEqual(["markup-1"]);
  });

  it("lets go of its copy once the device keeps the drawing, so a newer one kept from another tab shows", () => {
    const fake = fakeStorage({});
    installStorage(fake.storage);
    openLayout();
    draw();
    const theirs = serializePlannerMarkup([{ ...KEPT_STROKE, id: "markup-7" }]);
    fake.kept.set(KEY, theirs);
    toThePlanAndBack();
    expect(strokeIds()).toEqual(["markup-7"]);
  });

  it("writes nothing back as a layout opens, so a kept drawing it cannot read as one stays as it was", () => {
    const fake = fakeStorage({ kept: "{ not a drawing" });
    installStorage(fake.storage);
    openLayout();
    expect(strokeIds()).toEqual([]);
    expect(fake.writes).toEqual([]);
    expect(fake.kept.get(KEY)).toBe("{ not a drawing");
  });
});
