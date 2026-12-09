import { StrictMode } from "react";
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditorStore } from "../../../stores/editor-store.js";
import { usePlacementStore } from "../../../stores/placement-store.js";
import { placedItemToEditor } from "../../../components/editor/EditorBridge.js";
import { currentFurniturePresentation } from "../../presentation-channel.js";
import {
  EMPTY_ROOM,
  HOLD_CAP_MS,
  HOLD_LIMIT_MS,
  REPLAY_SETTLE_MS,
  SAME_PRESS_MS,
  hasSeenLayout,
  hurryAssembly,
  markLayoutSeen,
  notePressOverShow,
  pressBelongsToTheAsking,
  pressEndsAssembly,
  requestAssemblyReplay,
  resetAssemblyRecallForTests,
  skipAssemblyToEnd,
  speedUpAssembly,
  takeHold,
  useAssemblyRecall,
  useAssemblyRecallStore,
} from "../recall.js";
import { grandHallDinner180 } from "../fixture.js";

const objects = grandHallDinner180().slice(0, 11).map((item) => placedItemToEditor(item, undefined));

/** A saved layout finishing its load, as loadConfiguration sets the store. */
function openLayout(configId: string): void {
  act(() => {
    useEditorStore.setState({ isLoading: true });
    useEditorStore.setState({ configId, objects, isLoading: false, error: null });
  });
}

function request(): ReturnType<typeof useAssemblyRecallStore.getState>["request"] {
  return useAssemblyRecallStore.getState().request;
}

beforeEach(() => {
  resetAssemblyRecallForTests();
  useEditorStore.setState({ configId: null, objects: [], isLoading: false, isDirty: false, error: null });
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  resetAssemblyRecallForTests();
  usePlacementStore.setState({ placedItems: [] });
});

/** A device that asks for reduced motion: Windows with Animation effects off, a phone with Reduce Motion on. */
function asksForReducedMotion(): void {
  vi.spyOn(window, "matchMedia").mockImplementation((query: string): MediaQueryList => ({
    matches: query.includes("reduce"), media: query, onchange: null,
    addListener: () => undefined, removeListener: () => undefined,
    addEventListener: () => undefined, removeEventListener: () => undefined,
    dispatchEvent: () => false,
  }));
}

/** The Assembly on its stage over furniture, as GrandAssembly's mount leaves it: a replay asked for now is taken up. */
function onStageOverFurniture(): void {
  usePlacementStore.setState({ placedItems: grandHallDinner180().slice(0, 11) });
  act(() => { useAssemblyRecallStore.setState({ onStage: true }); });
}

describe("Layout Recall: a saved layout that opens assembles itself", () => {
  it("changes nothing where the device has not asked for the Assembly", () => {
    renderHook(() => { useAssemblyRecall(false, false, false); });
    openLayout("config-a");
    expect(request()).toBeNull();
    expect(currentFurniturePresentation()).toBeNull();
  });

  it("asks for the Assembly and holds the room empty the moment a layout opens", () => {
    renderHook(() => { useAssemblyRecall(true, true, false); });
    openLayout("config-a");
    expect(request()).toMatchObject({ configId: "config-a", reason: "open" });
    expect(currentFurniturePresentation()).toBe(EMPTY_ROOM);
  });

  it("plays a layout that finished loading before the planner was told", () => {
    openLayout("config-b");
    expect(request()).toBeNull();
    renderHook(() => { useAssemblyRecall(true, true, false); });
    expect(request()).toMatchObject({ configId: "config-b", reason: "open" });
  });

  it("plays a layout that was open before the planner's code had even loaded", () => {
    // The load finished while nothing was listening.
    useEditorStore.setState({ configId: "config-early", objects, isLoading: false, error: null });
    resetAssemblyRecallForTests();
    renderHook(() => { useAssemblyRecall(true, true, false); });
    expect(request()).toMatchObject({ configId: "config-early", reason: "open" });
    expect(currentFurniturePresentation()).toBe(EMPTY_ROOM);
  });

  it("does not replay a reload of the same layout (a save conflict)", () => {
    renderHook(() => { useAssemblyRecall(true, true, false); });
    openLayout("config-a");
    act(() => { useAssemblyRecallStore.setState({ request: null }); });
    openLayout("config-a");
    expect(request()).toBeNull();
    openLayout("config-c");
    expect(request()).toMatchObject({ configId: "config-c" });
  });

  it("does not replay that reload when the page shows its loading screen in the planner's place while it runs", () => {
    // Every open plays here and the link names the show, so only the reload rule can keep this one still.
    const first = renderHook(() => { useAssemblyRecall(true, true, false, false, true, true); });
    openLayout("config-a");
    expect(request()).toMatchObject({ configId: "config-a", reason: "open", asked: true });
    // The Assembly has played it.
    act(() => { useAssemblyRecallStore.setState({ request: null }); });
    // "Show her version" after a save conflict: the load begins, the planner gives way to the loading screen, the
    // load ends and the planner is back.
    act(() => { useEditorStore.setState({ isLoading: true }); });
    first.unmount();
    act(() => { useEditorStore.setState({ configId: "config-a", objects, isLoading: false, error: null }); });
    renderHook(() => { useAssemblyRecall(true, true, false, false, true, true); });
    expect(request()).toBeNull();
    expect(currentFurniturePresentation()).toBeNull();
    // Another layout opening in the same visit is an opening.
    openLayout("config-c");
    expect(request()).toMatchObject({ configId: "config-c", reason: "open" });
  });

  it("does not replay that reload in development either, where React mounts the planner twice", () => {
    const first = renderHook(() => { useAssemblyRecall(true, true, false, false, true, true); }, { wrapper: StrictMode });
    openLayout("config-a");
    expect(request()).toMatchObject({ configId: "config-a", reason: "open", asked: true });
    act(() => { useAssemblyRecallStore.setState({ request: null }); });
    act(() => { useEditorStore.setState({ isLoading: true }); });
    first.unmount();
    act(() => { useEditorStore.setState({ configId: "config-a", objects, isLoading: false, error: null }); });
    renderHook(() => { useAssemblyRecall(true, true, false, false, true, true); }, { wrapper: StrictMode });
    expect(request()).toBeNull();
    expect(currentFurniturePresentation()).toBeNull();
  });

  it("does not take that reload as an opening for a layout that opened empty and was furnished here", () => {
    // A new plan: there is nothing to announce as it opens, and furnishing it is not an opening.
    useEditorStore.setState({ configId: "config-new", objects: [], isLoading: false, error: null });
    const first = renderHook(() => { useAssemblyRecall(true, true, false, false, true, true); });
    act(() => { useEditorStore.setState({ objects }); });
    expect(request()).toBeNull();
    // Its save meets a conflict and the other version is shown.
    act(() => { useEditorStore.setState({ isLoading: true }); });
    first.unmount();
    act(() => { useEditorStore.setState({ configId: "config-new", objects, isLoading: false, error: null }); });
    renderHook(() => { useAssemblyRecall(true, true, false, false, true, true); });
    expect(request()).toBeNull();
    expect(currentFurniturePresentation()).toBeNull();
  });

  it("forgets the reload once the planner is back: leaving after it and returning is an opening", async () => {
    const first = renderHook(() => { useAssemblyRecall(true, true, false, false, true); });
    openLayout("config-a");
    act(() => { useAssemblyRecallStore.setState({ request: null }); });
    act(() => { useEditorStore.setState({ isLoading: true }); });
    first.unmount();
    act(() => { useEditorStore.setState({ configId: "config-a", objects, isLoading: false, error: null }); });
    const back = renderHook(() => { useAssemblyRecall(true, true, false, false, true); });
    expect(request()).toBeNull();
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
    back.unmount();
    renderHook(() => { useAssemblyRecall(true, true, false, false, true); });
    expect(request()).toMatchObject({ configId: "config-a", reason: "open" });
  });

  it("forgets a reload the planner never came back to: the next load of that layout is an opening", () => {
    const first = renderHook(() => { useAssemblyRecall(true, true, false, false, true); });
    openLayout("config-a");
    act(() => { useAssemblyRecallStore.setState({ request: null }); });
    act(() => { useEditorStore.setState({ isLoading: true }); });
    first.unmount();
    act(() => { useEditorStore.setState({ configId: "config-a", objects, isLoading: false, error: null }); });
    // The page was left while its loading screen was up. Later the layout is loaded afresh.
    openLayout("config-a");
    renderHook(() => { useAssemblyRecall(true, true, false, false, true); });
    expect(request()).toMatchObject({ configId: "config-a", reason: "open" });
  });

  it("takes another layout as an opening, even one that loads while the planner has given way to the loading screen", () => {
    const first = renderHook(() => { useAssemblyRecall(true, true, false, false, true); });
    openLayout("config-a");
    act(() => { useAssemblyRecallStore.setState({ request: null }); });
    // Another layout is opening: the store still names the open one until the new one has loaded.
    act(() => { useEditorStore.setState({ isLoading: true }); });
    first.unmount();
    act(() => { useEditorStore.setState({ configId: "config-b", objects, isLoading: false, error: null }); });
    renderHook(() => { useAssemblyRecall(true, true, false, false, true); });
    expect(request()).toMatchObject({ configId: "config-b", reason: "open" });
  });

  it("takes the same layout as an opening again once the planner has been left", () => {
    const first = renderHook(() => { useAssemblyRecall(true, true, false, false, true); });
    openLayout("config-a");
    act(() => { useAssemblyRecallStore.setState({ request: null }); });
    first.unmount();
    renderHook(() => { useAssemblyRecall(true, true, false, false, true); });
    expect(request()).toMatchObject({ configId: "config-a", reason: "open" });
  });

  it("lets the layout be seen as placed when the room is not one the Assembly plays in", () => {
    const { rerender } = renderHook(({ stage, elsewhere }) => { useAssemblyRecall(true, stage, elsewhere); }, {
      initialProps: { stage: false, elsewhere: false },
    });
    openLayout("config-a");
    expect(currentFurniturePresentation()).toBe(EMPTY_ROOM);
    rerender({ stage: false, elsewhere: true });
    expect(currentFurniturePresentation()).toBeNull();
    expect(request()).toBeNull();
  });

  it("never hides a layout for good: an untaken hold lapses, a taken one stays", () => {
    vi.useFakeTimers();
    renderHook(() => { useAssemblyRecall(true, false, false); });
    openLayout("config-a");
    act(() => { vi.advanceTimersByTime(HOLD_LIMIT_MS + 1); });
    expect(currentFurniturePresentation()).toBeNull();
    expect(request()).toBeNull();
    openLayout("config-d");
    takeHold();
    act(() => { vi.advanceTimersByTime(HOLD_LIMIT_MS * 3); });
    expect(currentFurniturePresentation()).toBe(EMPTY_ROOM);
  });

  it("keeps the hold while the Assembly's stage or code is still on its way, however slow the first load", () => {
    vi.useFakeTimers();
    const { rerender } = renderHook(({ stage, coming }) => { useAssemblyRecall(true, stage, false, coming); }, {
      initialProps: { stage: false, coming: true },
    });
    openLayout("config-a");
    act(() => { vi.advanceTimersByTime(HOLD_LIMIT_MS * 3); });
    expect(currentFurniturePresentation()).toBe(EMPTY_ROOM);
    expect(request()).toMatchObject({ configId: "config-a", reason: "open" });
    rerender({ stage: true, coming: false });
    expect(request()).toMatchObject({ configId: "config-a", reason: "open" });
  });

  it("keeps the hold while the 3D view builds the hall the Assembly plays in, however long after its code is in", () => {
    // T-742: the room known and its code in, the Assembly mounts only once the 3D view has built the hall. That first
    // build held a page's main thread for 5.5 s on a desktop and longer on CI's software renderer; the limit then ran
    // out under it and the show was dropped, the Skip never shown.
    vi.useFakeTimers();
    const { rerender } = renderHook(({ stage, coming }) => { useAssemblyRecall(true, stage, false, coming); }, {
      initialProps: { stage: false, coming: true },
    });
    openLayout("config-a");
    rerender({ stage: true, coming: false });
    act(() => { vi.advanceTimersByTime(HOLD_LIMIT_MS * 3); });
    expect(request()).toMatchObject({ configId: "config-a", reason: "open" });
    expect(currentFurniturePresentation()).toBe(EMPTY_ROOM);
    // On its stage at last: the Assembly takes the hold over.
    act(() => { useAssemblyRecallStore.setState({ onStage: true }); });
    takeHold();
    act(() => { vi.advanceTimersByTime(HOLD_CAP_MS); });
    expect(request()).toMatchObject({ configId: "config-a", reason: "open" });
    expect(currentFurniturePresentation()).toBe(EMPTY_ROOM);
  });

  it("gives the Assembly the whole limit to take the hold once its stage is there", () => {
    vi.useFakeTimers();
    const { rerender } = renderHook(({ stage, coming }) => { useAssemblyRecall(true, stage, false, coming); }, {
      initialProps: { stage: false, coming: true },
    });
    openLayout("config-a");
    act(() => { vi.advanceTimersByTime(HOLD_LIMIT_MS - 100); });
    rerender({ stage: true, coming: false });
    act(() => { useAssemblyRecallStore.setState({ onStage: true }); });
    act(() => { vi.advanceTimersByTime(HOLD_LIMIT_MS - 1); });
    expect(request()).toMatchObject({ configId: "config-a" });
    expect(currentFurniturePresentation()).toBe(EMPTY_ROOM);
    act(() => { vi.advanceTimersByTime(2); });
    expect(request()).toBeNull();
    expect(currentFurniturePresentation()).toBeNull();
  });

  it("still never hides a layout for good: a stage that never arrives lets it go at the cap", () => {
    vi.useFakeTimers();
    renderHook(() => { useAssemblyRecall(true, false, false, true); });
    openLayout("config-a");
    act(() => { vi.advanceTimersByTime(HOLD_CAP_MS - 1); });
    expect(currentFurniturePresentation()).toBe(EMPTY_ROOM);
    act(() => { vi.advanceTimersByTime(2); });
    expect(currentFurniturePresentation()).toBeNull();
    expect(request()).toBeNull();
  });

  it("still never hides a layout for good: an Assembly that never gets onto its stage lets it go at the cap", () => {
    vi.useFakeTimers();
    renderHook(() => { useAssemblyRecall(true, true, false); });
    openLayout("config-a");
    act(() => { vi.advanceTimersByTime(HOLD_CAP_MS - 1); });
    expect(currentFurniturePresentation()).toBe(EMPTY_ROOM);
    act(() => { vi.advanceTimersByTime(2); });
    expect(currentFurniturePresentation()).toBeNull();
    expect(request()).toBeNull();
  });

  it("opens a layout this device has already seen as placed (the first-open rule)", () => {
    markLayoutSeen("config-seen");
    renderHook(() => { useAssemblyRecall(true, true, false); });
    openLayout("config-seen");
    expect(request()).toBeNull();
    expect(currentFurniturePresentation()).toBeNull();
  });

  it("plays a seen layout again where the device plays on every open (?assembly=accio)", () => {
    markLayoutSeen("config-seen");
    renderHook(() => { useAssemblyRecall(true, true, false, false, true); });
    openLayout("config-seen");
    expect(request()).toMatchObject({ configId: "config-seen", reason: "open" });
    expect(currentFurniturePresentation()).toBe(EMPTY_ROOM);
  });

  it("replays a seen layout when Present asks", () => {
    markLayoutSeen("config-a");
    useEditorStore.setState({ configId: "config-a" });
    onStageOverFurniture();
    expect(requestAssemblyReplay()).toBe(true);
    expect(request()).toMatchObject({ configId: "config-a", reason: "replay" });
  });

  it("counts a layout this device furnished and saved as seen", () => {
    act(() => { useEditorStore.setState({ configId: "config-mine", objects, isLoading: false, isDirty: true }); });
    expect(hasSeenLayout("config-mine")).toBe(false);
    act(() => { useEditorStore.setState({ isDirty: false }); });
    expect(hasSeenLayout("config-mine")).toBe(true);
  });

  it("does not count a layout that merely loaded after another was edited", () => {
    act(() => { useEditorStore.setState({ configId: "config-a", objects, isLoading: false, isDirty: true }); });
    act(() => { useEditorStore.setState({ configId: "config-b", objects, isLoading: false, isDirty: false }); });
    expect(hasSeenLayout("config-b")).toBe(false);
  });

  it("remembers the latest 200 layouts and shrugs off a damaged list", () => {
    for (let i = 0; i < 205; i += 1) markLayoutSeen(`config-${String(i)}`);
    expect(hasSeenLayout("config-0")).toBe(false);
    expect(hasSeenLayout("config-204")).toBe(true);
    window.localStorage.setItem("venviewer.assembly.seen", "{not json");
    expect(hasSeenLayout("config-204")).toBe(false);
    markLayoutSeen("config-1");
    expect(hasSeenLayout("config-1")).toBe(true);
  });

  it("speeds the show up only while it plays, and sends it to its end on the second press", () => {
    speedUpAssembly();
    expect(useAssemblyRecallStore.getState().fast).toBe(false);
    act(() => { useAssemblyRecallStore.setState({ active: true }); });
    speedUpAssembly();
    expect(useAssemblyRecallStore.getState().fast).toBe(true);
    const before = useAssemblyRecallStore.getState().skipNonce;
    skipAssemblyToEnd();
    expect(useAssemblyRecallStore.getState().skipNonce).toBe(before + 1);
  });

  it("replays the open layout on request", () => {
    useEditorStore.setState({ configId: "config-a" });
    onStageOverFurniture();
    expect(requestAssemblyReplay()).toBe(true);
    expect(request()).toMatchObject({ configId: "config-a", reason: "replay" });
  });

  it("asks for a replay only where the Assembly can take it up: on its stage, at rest, over furniture", () => {
    useEditorStore.setState({ configId: "config-a" });
    usePlacementStore.setState({ placedItems: grandHallDinner180().slice(0, 11) });
    // Nothing on its stage: a request would sit until the Assembly next mounted, and play then.
    expect(requestAssemblyReplay()).toBe(false);
    act(() => { useAssemblyRecallStore.setState({ onStage: true, active: true }); });
    // Mid-show: a request would start the show over.
    expect(requestAssemblyReplay()).toBe(false);
    act(() => { useAssemblyRecallStore.setState({ active: false, request: { nonce: 99, configId: "config-a", reason: "open", asked: false } }); });
    // An opening not yet taken up stays the one the Assembly plays (and marks seen).
    expect(requestAssemblyReplay()).toBe(false);
    expect(request()).toMatchObject({ nonce: 99, reason: "open" });
    act(() => { useAssemblyRecallStore.setState({ request: null }); });
    usePlacementStore.setState({ placedItems: [] });
    // An empty floor: the hold would wait for furniture that is not coming.
    expect(requestAssemblyReplay()).toBe(false);
    expect(request()).toBeNull();
    expect(currentFurniturePresentation()).toBeNull();
  });

  it("asks for no replay in the moment the show gives the room back: that press was meant for the show", () => {
    useEditorStore.setState({ configId: "config-a" });
    onStageOverFurniture();
    const now = vi.spyOn(performance, "now").mockReturnValue(10_000);
    act(() => { useAssemblyRecallStore.setState({ restedAt: 10_000 - REPLAY_SETTLE_MS + 1 }); });
    expect(requestAssemblyReplay()).toBe(false);
    expect(request()).toBeNull();
    now.mockReturnValue(10_001);
    expect(requestAssemblyReplay()).toBe(true);
    expect(request()).toMatchObject({ reason: "replay" });
  });

  it("hurries the show only while it plays: at speed on the first press, to its end on the second", () => {
    const before = useAssemblyRecallStore.getState().skipNonce;
    hurryAssembly();
    expect(useAssemblyRecallStore.getState()).toMatchObject({ fast: false, skipNonce: before });
    act(() => { useAssemblyRecallStore.setState({ active: true }); });
    hurryAssembly();
    expect(useAssemblyRecallStore.getState()).toMatchObject({ fast: true, skipNonce: before });
    hurryAssembly();
    expect(useAssemblyRecallStore.getState().skipNonce).toBe(before + 1);
  });

  it("leaves the show alone for a press within half a second of the press that asked for it: a doubled press is one press", () => {
    renderHook(() => { useAssemblyRecall(true, true, false); });
    onStageOverFurniture();
    expect(requestAssemblyReplay({ at: 10_000, fromKeys: true })).toBe(true);
    // The Assembly has taken it up and is on.
    act(() => { useAssemblyRecallStore.setState({ request: null, active: true }); });
    const before = useAssemblyRecallStore.getState().skipNonce;
    expect(pressBelongsToTheAsking(10_000 + SAME_PRESS_MS - 1)).toBe(true);
    hurryAssembly(10_000 + SAME_PRESS_MS - 1);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ fast: false, skipNonce: before });
    expect(pressBelongsToTheAsking(10_000 + SAME_PRESS_MS)).toBe(false);
    hurryAssembly(10_000 + SAME_PRESS_MS);
    expect(useAssemblyRecallStore.getState()).toMatchObject({ fast: true, skipNonce: before });
  });

  it("asks for nothing as a pointer lets go if it went down while the show had the room; the keys have no pointer", () => {
    renderHook(() => { useAssemblyRecall(true, true, false); });
    onStageOverFurniture();
    // The Assembly's listener saw this press begin over the show (it ended the show on its way down).
    notePressOverShow(true);
    expect(requestAssemblyReplay({ at: 20_000, fromKeys: false })).toBe(false);
    expect(request()).toBeNull();
    expect(requestAssemblyReplay({ at: 20_000, fromKeys: true })).toBe(true);
    act(() => { useAssemblyRecallStore.setState({ request: null }); });
    // A press that went down with the room at rest asks.
    notePressOverShow(false);
    expect(requestAssemblyReplay({ at: 30_000, fromKeys: false })).toBe(true);
  });

  it("ends the show on the first press where the device asks for reduced motion: it is never played on at speed there", () => {
    asksForReducedMotion();
    act(() => { useAssemblyRecallStore.setState({ active: true }); });
    const before = useAssemblyRecallStore.getState().skipNonce;
    hurryAssembly();
    expect(useAssemblyRecallStore.getState()).toMatchObject({ fast: false, skipNonce: before + 1 });
  });

  it("says what the next press does: it ends a show already hurried, and any show where the device asks for reduced motion", () => {
    expect(pressEndsAssembly(false, false)).toBe(false);
    expect(pressEndsAssembly(true, false)).toBe(true);
    expect(pressEndsAssembly(false, true)).toBe(true);
    expect(pressEndsAssembly(true, true)).toBe(true);
  });

  it("lets the furniture go when the planner closes", () => {
    const { unmount } = renderHook(() => { useAssemblyRecall(true, true, false); });
    openLayout("config-a");
    unmount();
    expect(currentFurniturePresentation()).toBeNull();
    expect(useAssemblyRecallStore.getState()).toMatchObject({ request: null, active: false });
  });
});

describe("a show someone asked to see", () => {
  it("marks an opening as asked for only where the planner says this open's own link asks", () => {
    const quiet = renderHook(() => { useAssemblyRecall(true, true, false, false, true, false); });
    openLayout("config-a");
    expect(request()).toMatchObject({ configId: "config-a", reason: "open", asked: false });
    quiet.unmount();
    renderHook(() => { useAssemblyRecall(true, true, false, false, true, true); });
    openLayout("config-b");
    expect(request()).toMatchObject({ configId: "config-b", reason: "open", asked: true });
  });

  it("knows the link asked even for a layout that finished loading before the planner mounted", () => {
    openLayout("config-early");
    renderHook(() => { useAssemblyRecall(true, true, false, false, false, true); });
    expect(request()).toMatchObject({ configId: "config-early", reason: "open", asked: true });
  });

  it("holds nothing on a device that asks for reduced motion when nobody asked: the layout is there at once", () => {
    asksForReducedMotion();
    const first = renderHook(() => { useAssemblyRecall(true, true, false); });
    openLayout("config-a");
    expect(request()).toBeNull();
    expect(currentFurniturePresentation()).toBeNull();
    first.unmount();
    // Nor for a layout that finished loading before the planner mounted, where every open plays.
    openLayout("config-b");
    renderHook(() => { useAssemblyRecall(true, true, false, false, true, false); });
    expect(request()).toBeNull();
    expect(currentFurniturePresentation()).toBeNull();
  });

  it("holds the room there for an opening whose own link names the show: that show will play", () => {
    asksForReducedMotion();
    renderHook(() => { useAssemblyRecall(true, true, false, false, true, true); });
    openLayout("config-a");
    expect(request()).toMatchObject({ configId: "config-a", reason: "open", asked: true });
    expect(currentFurniturePresentation()).toBe(EMPTY_ROOM);
  });

  it("marks every replay as asked for: a press on Present is a person asking", () => {
    renderHook(() => { useAssemblyRecall(true, true, false); });
    onStageOverFurniture();
    expect(requestAssemblyReplay()).toBe(true);
    expect(request()).toMatchObject({ reason: "replay", asked: true });
  });
});
