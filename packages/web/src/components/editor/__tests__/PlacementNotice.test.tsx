import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { PlacementNotice } from "../PlacementNotice.js";
import { PLACEMENT_NOTICE_MS, usePlacementNoticeStore } from "../../../stores/placement-notice-store.js";
import { useCatalogueStore } from "../../../stores/catalogue-store.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { emptyHistory, MAX_HISTORY_ENTRIES } from "../../../lib/editor-history.js";
import { capReachedLine } from "../../../lib/placement-cap.js";

const LINE = capReachedLine(4);
const LINE_WORDS = "The venue has 4 of these, and all 4 are placed; move one to use it elsewhere.";
const PASTED = "Pasted 1 table from the Grand Hall";

/** A change to the layout: one step on the undo timeline. */
const change = (id: string): void => { act(() => { useEditorStore.getState().addObject(id, 1, 0, 2); }); };
/** A change and the receipt posted for it in the same turn, as the planner posts one. */
const changeWithItsReceipt = (id: string): void => {
  act(() => {
    useEditorStore.getState().addObject(id, 1, 0, 2);
    usePlacementNoticeStore.getState().post(PASTED, { undo: true });
  });
};
const words = (): string | null => screen.queryByTestId("placement-notice")?.textContent ?? null;
const itsUndo = (): HTMLButtonElement => within(screen.getByTestId("placement-notice")).getByRole<HTMLButtonElement>("button", { name: "Undo" });
const noUndo = (): boolean => screen.queryByTestId("placement-notice")?.querySelector("button") === null;
/** The keyboard comes to the line's key, as Tab brings it: no pointer pressed the key. */
const keyboardOnKey = (): void => { act(() => { itsUndo().focus(); }); };
/** A pointer presses the line's key, as a mouse does: a browser then gives the pressed button the keyboard too. */
const pointerOnKey = (): void => { fireEvent.pointerDown(itsUndo()); act(() => { itsUndo().focus(); }); };

beforeEach(() => {
  usePlacementNoticeStore.getState().dismiss();
  useCatalogueStore.getState().clearSelection();
  useEditorStore.getState().reset();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  usePlacementNoticeStore.getState().dismiss();
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.getState().reset();
});

describe.each([
  { label: "desktop", mobile: false, className: "placement-notice" },
  { label: "phone", mobile: true, className: "placement-notice is-mobile" },
])("PlacementNotice ($label)", ({ mobile, className }) => {
  it("keeps a polite status region mounted and puts the line in it", () => {
    render(<PlacementNotice mobile={mobile} />);
    const region = screen.getByTestId("placement-notice-region");
    expect(region.getAttribute("role")).toBe("status");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.className).toBe(className);
    expect(region.textContent).toBe("");

    act(() => { usePlacementNoticeStore.getState().post(LINE); });
    expect(words()).toBe(LINE_WORDS);
  });

  it("offers Undo beside a receipt for the change that came with it, and one press takes that change back", () => {
    render(<PlacementNotice mobile={mobile} />);
    changeWithItsReceipt("a1");
    expect(words()).toBe(`${PASTED}Undo`);

    fireEvent.click(itsUndo());

    expect(useEditorStore.getState().objects).toEqual([]);
    expect(screen.queryByTestId("placement-notice")).toBeNull();
  });

  it("offers nothing beside a line that is no receipt, though a change came with it", () => {
    render(<PlacementNotice mobile={mobile} />);
    act(() => {
      useEditorStore.getState().addObject("a1", 1, 0, 2);
      usePlacementNoticeStore.getState().post(LINE);
    });

    expect(words()).toBe(LINE_WORDS);
    expect(noUndo()).toBe(true);
  });

  it("offers no Undo beside a receipt that no change came with: the press would take back something else", () => {
    render(<PlacementNotice mobile={mobile} />);
    change("a1");
    act(() => { usePlacementNoticeStore.getState().post(PASTED, { undo: true }); });

    expect(words()).toBe(PASTED);
    expect(noUndo()).toBe(true);
    // Such a line is words alone: a later change does not take it away.
    change("a2");
    expect(words()).toBe(PASTED);
  });

  it("offers no Undo while there is no change to take back", () => {
    render(<PlacementNotice mobile={mobile} />);
    act(() => { usePlacementNoticeStore.getState().post(PASTED, { undo: true }); });

    expect(words()).toBe(PASTED);
    expect(noUndo()).toBe(true);
  });

  it("knows a receipt by its change, not by how many changes there are: Undo is offered on a full timeline too", () => {
    render(<PlacementNotice mobile={mobile} />);
    act(() => { for (let n = 0; n < MAX_HISTORY_ENTRIES + 2; n += 1) useEditorStore.getState().addObject(`full-${String(n)}`, 1, 0, 2); });
    expect(useEditorStore.getState().history.past).toHaveLength(MAX_HISTORY_ENTRIES);

    changeWithItsReceipt("a1");

    expect(words()).toBe(`${PASTED}Undo`);
  });

  // Showing the newer version of a layout replaces the timeline with one step, which takes the number the last
  // step had.
  it("offers Undo for a change that replaced the whole timeline, though its number is the old one's", () => {
    render(<PlacementNotice mobile={mobile} />);
    change("a1");
    const before = useEditorStore.getState().history.past.at(-1)?.seq;

    act(() => {
      useEditorStore.setState({ history: emptyHistory() });
      useEditorStore.getState().bumpHistoryEpoch();
      useEditorStore.getState().addObject("b1", 1, 0, 2);
      usePlacementNoticeStore.getState().post(PASTED, { undo: true });
    });

    expect(useEditorStore.getState().history.past.at(-1)?.seq).toBe(before);
    expect(words()).toBe(`${PASTED}Undo`);
  });

  it("takes the receipt away once something else is the last change, which that Undo would take back instead", () => {
    render(<PlacementNotice mobile={mobile} />);
    changeWithItsReceipt("a1");
    expect(words()).toBe(`${PASTED}Undo`);

    change("a2");

    expect(screen.queryByTestId("placement-notice")).toBeNull();
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
  });

  it("takes the receipt away when its change is taken back some other way, and does not bring it back for the next change", () => {
    render(<PlacementNotice mobile={mobile} />);
    changeWithItsReceipt("a1");

    act(() => { useEditorStore.getState().undo(); });
    expect(screen.queryByTestId("placement-notice")).toBeNull();

    // The next change takes the undone one's place on the timeline.
    change("a2");
    expect(screen.queryByTestId("placement-notice")).toBeNull();
    expect(useEditorStore.getState().objects).toHaveLength(1);
  });

  it("takes the receipt away when the timeline starts over, as it does when another layout is opened", () => {
    render(<PlacementNotice mobile={mobile} />);
    changeWithItsReceipt("a1");

    act(() => { useEditorStore.getState().reset(); });

    expect(screen.queryByTestId("placement-notice")).toBeNull();
  });

  // The 2D plan mounts a line of its own in the room's place. What a receipt already standing was posted for is not
  // known to it, so it shows the words and offers nothing.
  it("shows a receipt already standing as it mounts in words alone, whatever has changed since", () => {
    changeWithItsReceipt("a1");
    change("a2");

    render(<PlacementNotice mobile={mobile} />);

    expect(words()).toBe(PASTED);
    expect(noUndo()).toBe(true);
    change("a3");
    expect(words()).toBe(PASTED);
    expect(noUndo()).toBe(true);
  });

  // The 2D plan keeps its line mounted while an act of the timeline is previewed. Nothing is undone then, so a press
  // would only put the line away.
  it("keeps its Undo from a press while the timeline is previewed, and keeps the line", () => {
    render(<PlacementNotice mobile={mobile} />);
    changeWithItsReceipt("a1");
    act(() => { useLayoutTimelinePreviewStore.getState().showPending("Opening frozen phase"); });

    expect(itsUndo().disabled).toBe(true);
    fireEvent.click(itsUndo());
    expect(useEditorStore.getState().objects).toHaveLength(1);
    expect(words()).toBe(`${PASTED}Undo`);

    act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
    expect(itsUndo().disabled).toBe(false);
  });

  it.each([
    { by: "the keyboard", on: (key: HTMLElement) => { key.focus(); }, off: (key: HTMLElement) => { key.blur(); } },
    { by: "a pointer", on: (key: HTMLElement) => { fireEvent.pointerEnter(key); }, off: (key: HTMLElement) => { fireEvent.pointerLeave(key); } },
  ])("stays while $by is on its key, and has its few seconds again after", ({ on, off }) => {
    vi.useFakeTimers();
    render(<PlacementNotice mobile={mobile} />);
    changeWithItsReceipt("a1");

    act(() => { on(itsUndo()); });
    act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS * 3); });
    expect(words()).toBe(`${PASTED}Undo`);

    act(() => { off(itsUndo()); });
    act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS - 1); });
    expect(words()).toBe(`${PASTED}Undo`);
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByTestId("placement-notice")).toBeNull();
  });

  it.skipIf(mobile).each([
    { to: "the planner's own Undo", off: false, expected: "planner-command-action-undo" },
    { to: "Redo beside it when nothing is left to undo", off: true, expected: "planner-command-action-redo" },
  ])("hands the keyboard to $to when the receipt leaves with the keyboard on its key", async ({ off, expected }) => {
    render(<>
      <button type="button" data-testid="planner-command-action-undo" disabled={off}>Undo the last change</button>
      <button type="button" data-testid="planner-command-action-redo">Redo</button>
      <PlacementNotice mobile={mobile} />
    </>);
    changeWithItsReceipt("a1");
    keyboardOnKey();
    expect(document.activeElement).toBe(itsUndo());

    await act(async () => { fireEvent.click(itsUndo()); await Promise.resolve(); });

    expect(screen.queryByTestId("placement-notice")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId(expected));
  });

  // A browser gives a pressed button the keyboard. Handed on to Redo, it would put a button under the next Space or
  // Enter, and Space is the timeline's play key: the table would go again, and Redo says nothing.
  it.skipIf(mobile)("leaves the keyboard alone when a pointer pressed the key, and hands it on only to a keyboard in use", async () => {
    render(<>
      <button type="button" data-testid="planner-command-action-undo" disabled>Undo the last change</button>
      <button type="button" data-testid="planner-command-action-redo">Redo</button>
      <PlacementNotice mobile={mobile} />
    </>);
    changeWithItsReceipt("a1");
    pointerOnKey();

    await act(async () => { fireEvent.click(itsUndo()); await Promise.resolve(); });

    expect(screen.queryByTestId("placement-notice")).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it.skipIf(mobile)("goes by the last thing used: a pointer after a key leaves the keyboard alone, a key after a pointer hands it on", async () => {
    render(<>
      <button type="button" data-testid="planner-command-action-undo">Undo the last change</button>
      <PlacementNotice mobile={mobile} />
    </>);
    changeWithItsReceipt("a1");
    keyboardOnKey();
    fireEvent.pointerDown(itsUndo());
    await act(async () => { fireEvent.click(itsUndo()); await Promise.resolve(); });
    expect(document.activeElement).toBe(document.body);

    changeWithItsReceipt("a2");
    pointerOnKey();
    fireEvent.keyDown(itsUndo(), { key: "Enter" });
    fireEvent.keyUp(itsUndo(), { key: "Enter" });
    await act(async () => { fireEvent.click(itsUndo()); await Promise.resolve(); });
    expect(document.activeElement).toBe(screen.getByTestId("planner-command-action-undo"));
  });

  // Enter presses at the key's down and repeats while it is held; Space presses at its release. A key still held when
  // the keyboard is handed on would repeat on the planner's Undo or Redo: Redo takes the table away again.
  it.skipIf(mobile)("waits for the key to be let go before handing the keyboard on, so a held Enter does not repeat on the planner's own Undo or Redo", async () => {
    render(<>
      <button type="button" data-testid="planner-command-action-undo">Undo the last change</button>
      <PlacementNotice mobile={mobile} />
    </>);
    changeWithItsReceipt("a1");
    keyboardOnKey();
    fireEvent.keyDown(itsUndo(), { key: "Enter" });

    await act(async () => { fireEvent.click(itsUndo()); await Promise.resolve(); });
    expect(document.activeElement).toBe(document.body);

    // Another key let go while Enter is still down does not give it up.
    await act(async () => { fireEvent.keyUp(document.body, { key: "Shift" }); await Promise.resolve(); });
    expect(document.activeElement).toBe(document.body);

    await act(async () => { fireEvent.keyUp(document.body, { key: "Enter" }); await Promise.resolve(); });
    expect(document.activeElement).toBe(screen.getByTestId("planner-command-action-undo"));
  });

  it.skipIf(mobile)("hands the keyboard on after a while when no key release is heard", async () => {
    vi.useFakeTimers();
    render(<>
      <button type="button" data-testid="planner-command-action-undo">Undo the last change</button>
      <PlacementNotice mobile={mobile} />
    </>);
    changeWithItsReceipt("a1");
    keyboardOnKey();
    fireEvent.keyDown(itsUndo(), { key: "Enter" });
    await act(async () => { fireEvent.click(itsUndo()); await Promise.resolve(); });
    expect(document.activeElement).toBe(document.body);

    await act(async () => { await vi.advanceTimersByTimeAsync(10_100); });

    expect(document.activeElement).toBe(screen.getByTestId("planner-command-action-undo"));
  });

  it.skipIf(mobile)("hands the keyboard on at once for a key already let go, as Space is at its release", async () => {
    render(<>
      <button type="button" data-testid="planner-command-action-undo">Undo the last change</button>
      <PlacementNotice mobile={mobile} />
    </>);
    changeWithItsReceipt("a1");
    keyboardOnKey();
    fireEvent.keyDown(itsUndo(), { key: " " });
    fireEvent.keyUp(itsUndo(), { key: " " });

    await act(async () => { fireEvent.click(itsUndo()); await Promise.resolve(); });

    expect(document.activeElement).toBe(screen.getByTestId("planner-command-action-undo"));
  });

  // The window losing the keyboard blurs the key and gives it back when the person returns: the line waits, and the
  // keyboard stays in use.
  it("keeps the line while the window has gone to another, with the keyboard on its key", () => {
    vi.useFakeTimers();
    render(<PlacementNotice mobile={mobile} />);
    changeWithItsReceipt("a1");
    keyboardOnKey();
    const focus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    try {
      act(() => { itsUndo().blur(); });
      act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS * 3); });

      expect(words()).toBe(`${PASTED}Undo`);
    } finally {
      focus.mockRestore();
    }
  });

  it.skipIf(mobile)("hands the keyboard to More on a narrow desk when the deck has neither Undo nor Redo to take it", async () => {
    render(<>
      <button type="button" className="reference-more-tools" aria-label="More planner tools">More</button>
      <PlacementNotice mobile={mobile} />
    </>);
    changeWithItsReceipt("a1");
    keyboardOnKey();

    await act(async () => { fireEvent.click(itsUndo()); await Promise.resolve(); });

    expect(document.activeElement).toBe(screen.getByRole("button", { name: "More planner tools" }));
  });

  // A pointer that pressed the key and went on to something else is not still pressing it: the keyboard that comes back to
  // the key later is a keyboard, and what it leaves from is handed on.
  it.skipIf(mobile)("hands the keyboard on from a key the keyboard came back to after a pointer had pressed it and left", async () => {
    render(<>
      <button type="button" data-testid="planner-command-action-undo">Undo the last change</button>
      <button type="button" data-testid="somewhere-else">Elsewhere</button>
      <PlacementNotice mobile={mobile} />
    </>);
    changeWithItsReceipt("a1");
    pointerOnKey();
    act(() => { screen.getByTestId("somewhere-else").focus(); });
    keyboardOnKey();

    await act(async () => { change("a2"); await Promise.resolve(); });

    expect(screen.queryByTestId("placement-notice")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("planner-command-action-undo"));
  });

  it.skipIf(mobile)("hands the keyboard on when the line is cleared with it on the key", async () => {
    render(<>
      <button type="button" data-testid="planner-command-action-undo">Undo the last change</button>
      <PlacementNotice mobile={mobile} />
    </>);
    changeWithItsReceipt("a1");
    keyboardOnKey();

    await act(async () => { change("a2"); await Promise.resolve(); });

    expect(screen.queryByTestId("placement-notice")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId("planner-command-action-undo"));
  });

  // Undo chooses the pieces again, so a phone's bar then offers Done, Rotate, Delete and View, and More (the only
  // button there with aria-expanded) is not drawn. The bar may not have settled when the line goes.
  it.runIf(mobile)("hands the keyboard to the first button of a phone's bar, which has no More once the pieces are chosen again", async () => {
    vi.useFakeTimers();
    render(<PlacementNotice mobile />);
    changeWithItsReceipt("a1");
    keyboardOnKey();
    const bar = document.createElement("div");
    bar.setAttribute("data-testid", "planner-toolbar");
    for (const name of ["Done", "Rotate", "Delete", "View"]) {
      const button = document.createElement("button");
      button.textContent = name;
      bar.append(button);
    }

    // The bar is drawn a frame after the line goes: the first look finds none.
    act(() => { fireEvent.click(itsUndo()); });
    await act(async () => { await Promise.resolve(); });
    expect(document.activeElement).toBe(document.body);
    document.body.append(bar);
    await act(async () => { await vi.advanceTimersByTimeAsync(40); });

    try {
      expect(bar.querySelector("[aria-expanded]")).toBeNull();
      expect(document.activeElement).toBe(bar.querySelector("button"));
    } finally {
      bar.remove();
    }
  });

  // The bar may hold a button that cannot take the keyboard (one that is not drawn, or is hidden by the page): the next
  // one does.
  it.runIf(mobile)("goes on to the next button of a phone's bar when the first cannot take the keyboard", async () => {
    render(<PlacementNotice mobile />);
    changeWithItsReceipt("a1");
    keyboardOnKey();
    const bar = document.createElement("div");
    bar.setAttribute("data-testid", "planner-toolbar");
    const hidden = document.createElement("button");
    hidden.focus = (): void => undefined;
    const second = document.createElement("button");
    bar.append(hidden, second);
    document.body.append(bar);

    await act(async () => { fireEvent.click(itsUndo()); await Promise.resolve(); });

    try {
      expect(document.activeElement).toBe(second);
    } finally {
      bar.remove();
    }
  });

  it.runIf(mobile)("looks for a phone's bar for ten frames, and then stops", async () => {
    vi.useFakeTimers();
    const frames = vi.spyOn(window, "requestAnimationFrame");
    render(<PlacementNotice mobile />);
    changeWithItsReceipt("a1");
    keyboardOnKey();
    frames.mockClear();

    act(() => { fireEvent.click(itsUndo()); });
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });

    expect(frames).toHaveBeenCalledTimes(11);
  });

  it.runIf(mobile)("does not take the keyboard from where it has gone since, when the phone's bar comes after", async () => {
    vi.useFakeTimers();
    render(<>
      <button type="button" data-testid="elsewhere">Elsewhere</button>
      <PlacementNotice mobile />
    </>);
    changeWithItsReceipt("a1");
    keyboardOnKey();
    // The first look finds no bar and waits for a frame; the keyboard then goes elsewhere, and a bar that comes
    // after is not given it.
    await act(async () => { fireEvent.click(itsUndo()); await Promise.resolve(); });
    act(() => { screen.getByTestId("elsewhere").focus(); });
    const bar = document.createElement("div");
    bar.setAttribute("data-testid", "planner-toolbar");
    bar.append(document.createElement("button"));
    document.body.append(bar);

    await act(async () => { await vi.advanceTimersByTimeAsync(400); });

    try {
      expect(document.activeElement).toBe(screen.getByTestId("elsewhere"));
    } finally {
      bar.remove();
    }
  });

  // One hold for both: the line leaves only when neither a pointer nor the keyboard is on its key.
  it.each([
    { first: "the keyboard", then: "a pointer", on1: (key: HTMLElement) => { key.focus(); }, off1: (key: HTMLElement) => { key.blur(); }, on2: (key: HTMLElement) => { fireEvent.pointerEnter(key); }, off2: (key: HTMLElement) => { fireEvent.pointerLeave(key); } },
    { first: "a pointer", then: "the keyboard", on1: (key: HTMLElement) => { fireEvent.pointerEnter(key); }, off1: (key: HTMLElement) => { fireEvent.pointerLeave(key); }, on2: (key: HTMLElement) => { key.focus(); }, off2: (key: HTMLElement) => { key.blur(); } },
  ])("keeps the line while $first is still on its key after $then has come and gone", ({ on1, off1, on2, off2 }) => {
    vi.useFakeTimers();
    render(<PlacementNotice mobile={mobile} />);
    changeWithItsReceipt("a1");
    act(() => { on1(itsUndo()); });
    act(() => { on2(itsUndo()); });

    act(() => { off2(itsUndo()); });
    act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS * 3); });
    expect(words()).toBe(`${PASTED}Undo`);

    act(() => { off1(itsUndo()); });
    act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS); });
    expect(screen.queryByTestId("placement-notice")).toBeNull();
  });

  // The key leaves the page with a pointer still on it (the planner is put away for a timeline preview): no leave
  // or blur comes, and nothing would start the few seconds again.
  it("goes after its few seconds when its key leaves the page with a pointer on it", () => {
    vi.useFakeTimers();
    const view = render(<PlacementNotice mobile={mobile} />);
    changeWithItsReceipt("a1");
    act(() => { fireEvent.pointerEnter(itsUndo()); });
    act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS * 3); });
    expect(usePlacementNoticeStore.getState().notice).not.toBeNull();

    view.unmount();
    act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS - 1); });
    expect(usePlacementNoticeStore.getState().notice).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
  });

  it("does not start the few seconds of a line that has been replaced when the key of the old one leaves", () => {
    vi.useFakeTimers();
    render(<PlacementNotice mobile={mobile} />);
    changeWithItsReceipt("a1");
    act(() => { fireEvent.pointerEnter(itsUndo()); });
    act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS - 1); });

    changeWithItsReceipt("a2");

    // The new line has its own time from now, and the old one's leaving did not shorten it.
    act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS - 1); });
    expect(words()).toBe(`${PASTED}Undo`);
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByTestId("placement-notice")).toBeNull();
  });

  it("leaves a refused Undo's own line standing: it is what says why nothing came back", () => {
    const refused = "Nothing was undone: a table has a note that cannot be shown here.";
    render(<PlacementNotice mobile={mobile} />);
    changeWithItsReceipt("a1");
    const undo = useEditorStore.getState().undo;
    // The store refuses a step that would lose a piece holding a note this browser is not shown, and says so.
    useEditorStore.setState({ undo: () => { usePlacementNoticeStore.getState().post(refused); } });
    try {
      fireEvent.click(itsUndo());

      expect(words()).toBe(refused);
      expect(useEditorStore.getState().objects).toHaveLength(1);
    } finally {
      useEditorStore.setState({ undo });
    }
  });

  it("clears itself after a few seconds", () => {
    vi.useFakeTimers();
    render(<PlacementNotice mobile={mobile} />);
    act(() => { usePlacementNoticeStore.getState().post(LINE); });
    act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS - 1); });
    expect(screen.queryByTestId("placement-notice")).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1); });
    expect(screen.queryByTestId("placement-notice")).toBeNull();
  });

  // A reload that puts a held piece back posts its line in the same tick the loading screen gives way to the
  // planner, so the region was created already holding it, which screen readers do not reliably announce. The region
  // now goes into the page empty and the line arrives in it (delta review of #388 at 713dc3f1, C5).
  it("puts a line already standing when it mounts into the region once the region is in the page", () => {
    const stayed = "Table 9 stayed where it is, because it has a note that cannot be shown here.";
    usePlacementNoticeStore.getState().post(stayed);
    const changes: MutationRecord[] = [];
    const observer = new MutationObserver((records) => { changes.push(...records); });
    observer.observe(document.body, { childList: true, subtree: true });
    render(<PlacementNotice mobile={mobile} />);
    changes.push(...observer.takeRecords());
    observer.disconnect();

    const region = screen.getByTestId("placement-notice-region");
    expect(region.textContent).toBe(stayed);
    expect(changes.some((record) => record.target === region && [...record.addedNodes].some((node) => node.textContent === stayed))).toBe(true);
  });

  it("clears when the piece is put down or another is chosen", () => {
    useCatalogueStore.getState().selectItem("platform-narrow");
    render(<PlacementNotice mobile={mobile} />);
    act(() => { usePlacementNoticeStore.getState().post(LINE); });
    expect(screen.queryByTestId("placement-notice")).not.toBeNull();
    act(() => { useCatalogueStore.getState().clearSelection(); });
    expect(screen.queryByTestId("placement-notice")).toBeNull();
  });
});

// A line with a key takes a pointer, so on a desk it stands clear above what is pressed or read at the foot of the
// room, wherever that is. The page is laid out by a browser; here the boxes are given.
describe("PlacementNotice on a desk, over the foot of the room", () => {
  type Place = readonly [top: number, height: number, left?: number, right?: number];
  const box = ([top, height, left = 0, right = 320]: Place): DOMRect => ({ x: left, y: top, left, right, top, bottom: top + height, width: right - left, height, toJSON: () => ({}) });
  /** Where the line's own region stands now: a longer line is a wider one. */
  let regionAt: Place = [506, 54];
  beforeEach(() => { regionAt = [506, 54]; });
  /** The page as measured: the line's own region from 506 to 560 down the window and 0 to 320 across, and each named part where it is put (a name that begins with @ is a test id). */
  function laidOut(parts: Readonly<Record<string, Place>>): void {
    for (const name of Object.keys(parts)) {
      const part = document.createElement("div");
      if (name.startsWith("@")) {
        const [id = "", ...classes] = name.slice(1).split(".");
        part.setAttribute("data-testid", id);
        if (classes.length > 0) part.className = classes.join(" ");
      } else part.className = name;
      part.setAttribute("data-laid-out", "");
      if (name === "room-resolve-caption") part.setAttribute("data-visible", "true");
      if (name === "reference-when-ribbon") part.setAttribute("open", "");
      document.body.append(part);
    }
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function measured(this: Element): DOMRect {
      const testId = this.getAttribute("data-testid");
      if (testId === "placement-notice-region") return box(regionAt);
      const named = testId === null ? undefined : Object.keys(parts).find((key) => key === `@${testId}` || key.startsWith(`@${testId}.`));
      if (named !== undefined) return box(parts[named] ?? [0, 0, 0, 0]);
      return box(parts[this.className] ?? [0, 0, 0, 0]);
    });
  }
  const region = (): HTMLElement => screen.getByTestId("placement-notice-region");

  afterEach(() => { for (const part of document.body.querySelectorAll("[data-laid-out]")) part.remove(); });

  it("lifts a line with a key clear above the highest of the deck, the view bar and the room's caption, and lets it down as it goes", () => {
    laidOut({ "planner-command-deck": [520, 44], "reference-layer-controls": [470, 46], "room-resolve-caption": [430, 38] });
    render(<PlacementNotice />);
    expect(region().style.marginBottom).toBe("");

    changeWithItsReceipt("a1");
    // Its foot was at 560; six pixels above the caption's top is 424.
    expect(region().style.marginBottom).toBe("136px");

    fireEvent.click(itsUndo());
    expect(region().style.marginBottom).toBe("");
  });

  it("stands above the view bar alone when the caption is not showing", () => {
    laidOut({ "planner-command-deck": [520, 44], "reference-layer-controls": [470, 46] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");
    expect(region().style.marginBottom).toBe("96px");
  });

  it("stands above the command deck where there is no view bar", () => {
    laidOut({ "planner-command-deck": [520, 44] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");
    expect(region().style.marginBottom).toBe("46px");
  });

  it("leaves a line already clear of them where it is", () => {
    laidOut({ "planner-command-deck": [600, 44] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");
    expect(region().style.marginBottom).toBe("");
    expect(region().style.maxWidth).toBe("");
  });

  // A narrow window: the side columns are drawn over the room and would lie over the ends of the line.
  it("is no wider than the room between the side columns that reach its band, so its words wrap and its key is whole", () => {
    // Lifted 96 px, the line stands from 410 to 464. The left column reaches across to 60 and the panel on the right
    // starts at 250: the room between them, with six pixels clear of each, runs from 66 to 244, 178 wide, and its middle
    // is five pixels left of the line's own, at 160.
    laidOut({ "reference-layer-controls": [470, 46], "reference-left-dock": [100, 400, 0, 60], "reference-inspector-dock": [100, 330, 250, 400], "reference-view-switch": [500, 30, 200, 400] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");

    expect(region().style.marginBottom).toBe("96px");
    expect(region().style.maxWidth).toBe("178px");
    expect(region().style.marginLeft).toBe("-5px");

    fireEvent.click(itsUndo());
    expect(region().style.maxWidth).toBe("");
    expect(region().style.marginLeft).toBe("");
  });

  // Where one column is nearer than the other the line moves to the room there is, and does not shrink to what is
  // left on the nearer side of its own middle.
  it("moves to the room there is when one column is nearer than the other, and is as wide as it", () => {
    laidOut({ "reference-layer-controls": [470, 46], "reference-left-dock": [100, 400, 0, 120] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");

    // From 126 on, with nothing on the right: the line, 320 wide, would stand from 0, so it stands from 126.
    expect(region().style.maxWidth).toBe("");
    expect(region().style.marginLeft).toBe("126px");
  });

  // A second line in a row: the receipt for the next change replaces the one standing, so a line stays up while the
  // words in it change, and a longer one is in a different place from a shorter one.
  it("measures each line that comes, not only the first of a row", () => {
    laidOut({ "reference-layer-controls": [470, 46], "reference-left-dock": [100, 400, 0, 60], "reference-inspector-dock": [100, 330, 250, 400] });
    render(<PlacementNotice />);
    regionAt = [506, 54, 80, 240];
    changeWithItsReceipt("a1");
    expect(region().style.maxWidth).toBe("");

    regionAt = [506, 54, 0, 320];
    changeWithItsReceipt("a2");

    expect(region().style.maxWidth).toBe("178px");
  });

  // The furniture panel, open, is the widest thing drawn over the room and can cover where the line would stand.
  it("stands beside the furniture panel when it covers where the line would stand, as near its own middle as it can", () => {
    laidOut({ "planner-command-deck": [520, 44], "@furniture-panel": [70, 480, 0, 200] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");

    // The panel ends at 200: six pixels beyond it is 206, and a line 320 wide centred there stands from 206.
    expect(region().style.marginLeft).toBe("206px");
    expect(region().style.maxWidth).toBe("");

    fireEvent.click(itsUndo());
    expect(region().style.marginLeft).toBe("");
  });

  it("stands beside the panel and short of the column on the other side, its words wrapping", () => {
    laidOut({ "planner-command-deck": [520, 44], "@furniture-panel": [70, 480, 0, 200], "reference-inspector-dock": [100, 400, 480, 600] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");

    // From 206 to 474: 268 wide, its middle at 340.
    expect(region().style.maxWidth).toBe("268px");
    expect(region().style.marginLeft).toBe("180px");
  });

  // Little room beside the panel, and what there is would crush the words: the line stays where it stands, over the
  // panel and above it (a line with a key has the higher layer: see the stylesheet).
  it("stays where it is, over the panel, when no room worth moving to is left beside it", () => {
    laidOut({ "planner-command-deck": [520, 44], "@furniture-panel": [70, 480, 0, 200], "reference-inspector-dock": [100, 400, 380, 500] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");

    expect(region().style.marginLeft).toBe("");
    expect(region().style.maxWidth).toBe("");
  });

  // The planner's tools, open on a narrow desk, are a panel over the room as well.
  it("stands beside the planner's open tools too, in the room nearer its middle", () => {
    laidOut({ "planner-command-deck": [520, 44], "@planner-toolbar.reference-extra-tools": [70, 480, 300, 500] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");

    // Left of the tools: from 6 to 294, 288 wide, its middle at 150, ten pixels left of the line's own.
    expect(region().style.maxWidth).toBe("288px");
    expect(region().style.marginLeft).toBe("-10px");
  });

  it("stands where there is room beyond the tools when the room before them is too small", () => {
    laidOut({ "planner-command-deck": [520, 44], "@planner-toolbar.reference-extra-tools": [70, 480, 200, 440] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");

    expect(region().style.marginLeft).toBe("446px");
    expect(region().style.maxWidth).toBe("");
  });

  it("stands in the gap between the furniture panel and the tools when both are open", () => {
    laidOut({ "planner-command-deck": [520, 44], "@furniture-panel": [70, 480, 0, 100], "@planner-toolbar.reference-extra-tools": [70, 480, 520, 740] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");

    expect(region().style.marginLeft).toBe("106px");
  });

  it("measures again when the furniture panel changes size while the line stands", () => {
    const callbacks: (() => void)[] = [];
    vi.stubGlobal("ResizeObserver", class { constructor(callback: () => void) { callbacks.push(callback); } observe(): void { /* watched */ } disconnect(): void { /* done */ } });
    try {
      const parts: Record<string, Place> = { "planner-command-deck": [520, 44], "@furniture-panel": [70, 480, 0, 200] };
      laidOut(parts);
      render(<PlacementNotice />);
      changeWithItsReceipt("a1");
      expect(region().style.marginLeft).toBe("206px");

      parts["@furniture-panel"] = [70, 480, 0, 100];
      act(() => { for (const callback of callbacks) callback(); });

      expect(region().style.marginLeft).toBe("106px");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // The booking-time ribbon, open, stands on the foot of the room from about 1200 px wide and hangs from its top below that.
  it("stands above the booking-time ribbon when that is open on the foot of the room", () => {
    laidOut({ "planner-command-deck": [520, 44], "reference-when-ribbon": [400, 139] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");
    expect(region().style.marginBottom).toBe("166px");
  });

  // With the bottom dock open the ribbon stands higher, its foot 311 px above the foot of the window.
  it("stands above the booking-time ribbon with the dock open, where it stands higher on the window", () => {
    laidOut({ "planner-command-deck": [520, 44], "reference-when-ribbon": [190, 141] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");
    expect(region().style.marginBottom).toBe("376px");
  });

  it("is not lifted for a booking-time ribbon that hangs from the top of the room", () => {
    laidOut({ "planner-command-deck": [520, 44], "reference-when-ribbon": [14, 150] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");
    expect(region().style.marginBottom).toBe("46px");
  });

  it("is no narrower than a few words and its key, and stands in the middle of what room there is", () => {
    laidOut({ "reference-layer-controls": [470, 46], "reference-left-dock": [100, 400, 0, 100], "reference-inspector-dock": [100, 330, 170, 400] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");

    // From 106 to 164 is 58 wide: the line is 160 wide, its middle at 135, twenty-five pixels left of its own.
    expect(region().style.maxWidth).toBe("160px");
    expect(region().style.marginLeft).toBe("-25px");
  });

  it("leaves a column that lies across its middle to the layers: it can be neither side's", () => {
    laidOut({ "reference-layer-controls": [470, 46], "reference-left-dock": [100, 400, 100, 260] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");

    expect(region().style.maxWidth).toBe("");
    expect(region().style.marginLeft).toBe("");
  });

  it("stays between the columns, over the panel, when they leave no room beside it", () => {
    laidOut({ "reference-layer-controls": [470, 46], "reference-left-dock": [100, 400, 0, 60], "reference-inspector-dock": [100, 330, 250, 400], "@furniture-panel": [70, 480, 0, 200] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");

    expect(region().style.maxWidth).toBe("178px");
    expect(region().style.marginLeft).toBe("-5px");
  });

  it("leaves the furniture panel alone when it stops short of the line's band", () => {
    laidOut({ "planner-command-deck": [520, 44], "@furniture-panel": [70, 300, 0, 200] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");
    expect(region().style.marginLeft).toBe("");
  });

  // Beside the panel the line is held inside the window too: its far side is the window's edge when no column is there.
  it("stands beside the panel within the window's edge, its words wrapping", () => {
    regionAt = [506, 54, 600, 920];
    laidOut({ "planner-command-deck": [520, 44], "@furniture-panel": [70, 480, 400, 700] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");

    // From 706 to the window's 1024 less six: 312 wide, its middle at 862.
    expect(region().style.maxWidth).toBe("312px");
    expect(region().style.marginLeft).toBe("102px");
  });

  it("keeps its width where the columns stop short of its band or stand wide of it", () => {
    laidOut({ "reference-layer-controls": [470, 46], "reference-left-dock": [100, 300, 0, 60], "reference-inspector-dock": [100, 330, 380, 500] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");
    expect(region().style.maxWidth).toBe("");
  });

  it("leaves words without a key where they have always stood: they take no pointer", () => {
    laidOut({ "planner-command-deck": [520, 44], "reference-layer-controls": [470, 46], "reference-left-dock": [100, 400, 0, 60] });
    render(<PlacementNotice />);
    act(() => { usePlacementNoticeStore.getState().post(LINE); });
    expect(region().style.marginBottom).toBe("");
    expect(region().style.maxWidth).toBe("");
  });

  it("leaves a phone's line to its column on the bottom bar", () => {
    laidOut({ "planner-command-deck": [520, 44], "reference-layer-controls": [470, 46] });
    render(<PlacementNotice mobile />);
    changeWithItsReceipt("a1");
    expect(region().style.marginBottom).toBe("");
  });
});

// The browser draws what stands where, and no component case has a layout: the one fact that can be held here is the pair of
// numbers in the two files, a line with a key above the furniture panel it can stand over.
describe("the line's key is drawn above the furniture panel", () => {
  const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), "utf8").replace(/\r\n/gu, "\n");
  const panelLayer = (): number => Number(/const panelStyle[\s\S]*?zIndex: (\d+)/u.exec(read("../VerticalToolbox.tsx"))?.[1]);
  const lineLayer = (): number => Number(/\.placement-notice:has\(> \.placement-notice__line\.has-undo\)\s*\{[^}]*z-index:\s*(\d+)/u.exec(read("../PlacementNotice.css"))?.[1]);

  it("gives a line with a key a layer above the panel's, and the other lines their own below it", () => {
    expect(panelLayer()).toBeGreaterThan(0);
    expect(lineLayer()).toBeGreaterThan(panelLayer());
    expect(Number(/\.placement-notice \{[^}]*z-index:\s*(\d+)/u.exec(read("../PlacementNotice.css"))?.[1])).toBeLessThan(panelLayer());
  });
});

describe("placement notice store", () => {
  it("replaces the last line with a new one and keeps the newest timer", () => {
    vi.useFakeTimers();
    usePlacementNoticeStore.getState().post("First");
    act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS - 100); });
    usePlacementNoticeStore.getState().post("Second");
    act(() => { vi.advanceTimersByTime(200); });
    expect(usePlacementNoticeStore.getState().notice?.text).toBe("Second");
    act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS); });
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
  });

  it("dismisses only the line it was asked to", () => {
    usePlacementNoticeStore.getState().post("Kept");
    const id = usePlacementNoticeStore.getState().notice?.id ?? -1;
    usePlacementNoticeStore.getState().dismiss(id + 1);
    expect(usePlacementNoticeStore.getState().notice?.text).toBe("Kept");
    usePlacementNoticeStore.getState().dismiss(id);
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
  });

  it("leaves a line's own time running when another line is let go", () => {
    vi.useFakeTimers();
    usePlacementNoticeStore.getState().post("Timed");
    const id = usePlacementNoticeStore.getState().notice?.id ?? -1;
    usePlacementNoticeStore.getState().release(id + 1);
    act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS); });
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
  });

  it("holds and lets go only the line it was asked to", () => {
    vi.useFakeTimers();
    usePlacementNoticeStore.getState().post("Held");
    const id = usePlacementNoticeStore.getState().notice?.id ?? -1;
    usePlacementNoticeStore.getState().hold(id + 1);
    act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS); });
    expect(usePlacementNoticeStore.getState().notice).toBeNull();

    usePlacementNoticeStore.getState().post("Held again");
    const next = usePlacementNoticeStore.getState().notice?.id ?? -1;
    usePlacementNoticeStore.getState().hold(next);
    usePlacementNoticeStore.getState().release(next + 1);
    act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS * 2); });
    expect(usePlacementNoticeStore.getState().notice?.text).toBe("Held again");
    usePlacementNoticeStore.getState().release(next);
    act(() => { vi.advanceTimersByTime(PLACEMENT_NOTICE_MS); });
    expect(usePlacementNoticeStore.getState().notice).toBeNull();
  });
});
