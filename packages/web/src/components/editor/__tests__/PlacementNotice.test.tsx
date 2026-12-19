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

  it.each([
    { to: "the planner's own Undo", off: false, expected: "planner-command-action-undo" },
    { to: "Redo beside it when nothing is left to undo", off: true, expected: "planner-command-action-redo" },
  ])("hands the keyboard to $to when the receipt leaves with the keyboard on its key", async ({ off, expected }) => {
    render(<>
      <button type="button" data-testid="planner-command-action-undo" disabled={off}>Undo the last change</button>
      <button type="button" data-testid="planner-command-action-redo">Redo</button>
      <PlacementNotice mobile={mobile} />
    </>);
    changeWithItsReceipt("a1");
    act(() => { itsUndo().focus(); });
    expect(document.activeElement).toBe(itsUndo());

    await act(async () => { fireEvent.click(itsUndo()); await Promise.resolve(); });

    expect(screen.queryByTestId("placement-notice")).toBeNull();
    expect(document.activeElement).toBe(screen.getByTestId(expected));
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
  /** The page as measured: the line's own region from 506 to 560 down the window and 0 to 320 across, and each named part where it is put. */
  function laidOut(parts: Readonly<Record<string, Place>>): void {
    for (const name of Object.keys(parts)) {
      const part = document.createElement("div");
      part.className = name;
      part.setAttribute("data-laid-out", "");
      if (name === "room-resolve-caption") part.setAttribute("data-visible", "true");
      document.body.append(part);
    }
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function measured(this: Element): DOMRect {
      if (this.getAttribute("data-testid") === "placement-notice-region") return box([506, 54]);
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
    // starts at 250, so the nearer one is 90 px from the line's middle at 160.
    laidOut({ "reference-layer-controls": [470, 46], "reference-left-dock": [100, 400, 0, 60], "reference-inspector-dock": [100, 330, 250, 400], "reference-view-switch": [500, 30, 200, 400] });
    render(<PlacementNotice />);
    changeWithItsReceipt("a1");

    expect(region().style.marginBottom).toBe("96px");
    expect(region().style.maxWidth).toBe("168px");

    fireEvent.click(itsUndo());
    expect(region().style.maxWidth).toBe("");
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
