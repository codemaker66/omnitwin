import { StrictMode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditorStore, type EditorObject, type EditorSaveConflict } from "../../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { IN_THE_PLANNER, readyToSend, useSendPress } from "../use-send-press.js";

// Send saves the layout before it asks for anyone's details. When that save
// did not go through, the button went back to its first words and nothing said
// why: it looked like a button that does nothing.

const mocks = vi.hoisted(() => ({ prepare: vi.fn<(configId: string) => Promise<boolean>>() }));
vi.mock("../send-layout-flow.js", () => ({ prepareLayoutForGuestEnquiry: mocks.prepare }));
/** What the browser itself says of the connection, which can be ahead of the page's own flag. */
const browser = vi.hoisted(() => ({ online: true }));
vi.mock("../../../lib/online-status.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../lib/online-status.js")>()),
  browserSaysOnline: () => browser.online,
}));

const CLASH: EditorSaveConflict = {
  expectedRevision: 2, currentRevision: 3, message: "Layout changed on the server. Reload before saving again.",
  changedBy: null, changedAt: null, byYou: false, theirChange: null,
};
const CLASHED = { saveConflict: CLASH, saveError: "This layout changed in another tab. Reload the server copy before saving again.", saveErrorCode: "REVISION_CONFLICT" };
const FAILED = { saveError: "Request failed (HTTP 503).", saveErrorCode: "UNKNOWN" };

const SAYS = {
  preview: "Not sent: leave the preview first, then send again.",
  offlineKept: "Not sent: you are offline. Your changes are kept on this device. Send again when you are back online.",
  offlineNotKept: "Not sent: you are offline. Keep this page open, and send again when you are back online.",
  clashBesideItsNotice: "Not sent: this layout was changed in another tab. Choose which version to keep, then send again.",
  clashWithNoNotice: "Not sent: this layout was changed in another tab, and cannot be sent until that is settled.",
  locked: "Not sent: this layout is locked while the venue reviews it.",
  failed: "Not sent: your latest changes did not save. Send again to try once more.",
  threw: "Not sent: something went wrong on this page. Send again to try once more.",
  unsaved: "Not sent: your latest changes are not saved yet. Send again in a moment.",
};

beforeEach(() => {
  mocks.prepare.mockReset().mockResolvedValue(false);
  browser.online = true;
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.getState().reset();
  useEditorStore.setState({ configId: "plan", isPublicPreview: true, isOnline: true, isDirty: true });
});

afterEach(() => {
  cleanup();
  browser.online = true;
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.getState().reset();
  useEditorStore.setState({ isOnline: true });
});

/** The store as a save that did not go through leaves it. */
function saveLeaves(state: Partial<ReturnType<typeof useEditorStore.getState>>): void {
  mocks.prepare.mockImplementationOnce(() => {
    useEditorStore.setState(state);
    return Promise.resolve(false);
  });
}

function previewBegins(): void {
  useLayoutTimelinePreviewStore.getState().showScheduleGap("No room phase is scheduled now.");
}

describe("readyToSend", () => {
  it("is ready once the layout on the server is the one on screen", async () => {
    mocks.prepare.mockResolvedValueOnce(true);
    expect(await readyToSend("plan")).toEqual({ ready: true });
    expect(mocks.prepare).toHaveBeenCalledExactlyOnceWith("plan");
  });

  it("says that the latest changes did not save, whatever the server's own words, and that sending again is the next try", async () => {
    saveLeaves(FAILED);
    expect(await readyToSend("plan")).toEqual({ ready: false, stop: "failed", because: SAYS.failed });
  });

  it("does not call a save that threw one that is still on its way", async () => {
    mocks.prepare.mockRejectedValueOnce(new Error("the page's own fault"));
    expect(await readyToSend("plan")).toEqual({ ready: false, stop: "threw", because: SAYS.threw });
  });

  // Only the save notice settles a clash. Reloading the page does not: work kept on the device comes back with its
  // clash, and work that is not kept is lost. So nothing here says to reload.
  it("names no one for a clash, which the planner cannot know, and points to the planner's own choice in a place that has it", async () => {
    saveLeaves(CLASHED);
    expect(await readyToSend("plan", IN_THE_PLANNER)).toEqual({ ready: false, stop: "clash", because: SAYS.clashBesideItsNotice });
    // The choice stands though the save line has nothing left to say.
    saveLeaves({ saveConflict: CLASH, saveError: null, saveErrorCode: null });
    expect(await readyToSend("plan", IN_THE_PLANNER)).toEqual({ ready: false, stop: "clash", because: SAYS.clashBesideItsNotice });
  });

  it.each([
    ["the heads-up chrome's sheet, which shows a guest no save notice", CLASHED],
  ])("advises nothing about a clash where nothing it could say would work: %s", async (_where, left) => {
    saveLeaves(left);
    const send = await readyToSend("plan");
    expect(send).toEqual({ ready: false, stop: "clash", because: SAYS.clashWithNoNotice });
    expect(SAYS.clashWithNoNotice).not.toMatch(/reload|send again|notice/iu);
  });

  // The save line says where the work is only when it knows; so does this.
  it.each([
    [true, SAYS.offlineKept],
    [false, SAYS.offlineNotKept],
  ])("says when the device is offline, and where the changes are (kept on it: %s)", async (keptOnDevice, words) => {
    // As the store does for a guest's plan; a signed-out private plan has nowhere to keep them.
    useEditorStore.setState(keptOnDevice ? { spaceId: "room", venueId: "venue", configRevision: 2 } : { isPublicPreview: false });
    saveLeaves({ isOnline: false, saveError: null });
    expect(await readyToSend("plan")).toEqual({ ready: false, stop: "offline", because: words });
    expect(useEditorStore.getState().keptOnDevice).toBe(keptOnDevice);
  });

  it("takes the browser's own word for being offline, when the page has not heard yet", async () => {
    mocks.prepare.mockImplementationOnce(() => { browser.online = false; return Promise.resolve(false); });
    expect(await readyToSend("plan")).toMatchObject({ ready: false, stop: "offline" });
    expect(useEditorStore.getState().isOnline).toBe(true);
  });

  it("puts being offline before a clash, since a clash cannot be settled without a connection", async () => {
    saveLeaves({ ...CLASHED, isOnline: false });
    expect(await readyToSend("plan")).toMatchObject({ ready: false, stop: "offline" });
  });

  it("puts a preview before everything else, since it can be left whatever else is true", async () => {
    mocks.prepare.mockImplementationOnce(() => {
      previewBegins();
      useEditorStore.setState({ ...CLASHED, isOnline: false });
      return Promise.resolve(false);
    });
    expect(await readyToSend("plan")).toEqual({ ready: false, stop: "preview", because: SAYS.preview });
  });

  // The API names no piece ("... on that piece"): the planner knows which one the person wrote over, and says so first,
  // as its save notice does.
  it("says a save refused over a held note in the API's own words, with the piece named first", async () => {
    const refusal = "A note on this plan cannot be changed from here, and this save tried to change it. Clear the note you wrote on that piece.";
    const written: EditorObject = {
      id: "0a0a0a04-0000-4000-8000-000000000000", assetDefinitionId: "asset", label: "Table 4", notes: "TEST ONLY typed over",
      positionX: 0, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0,
      scale: 1, sortOrder: 0, clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null,
    };
    useEditorStore.setState({ notesIncluded: false, baseObjects: [{ ...written, notes: "", noteHeld: true }], objects: [written] });
    saveLeaves({ saveError: refusal, saveErrorCode: "NOTE_HELD" });
    expect(await readyToSend("plan")).toEqual({ ready: false, stop: "held-note", because: `Not sent. Table 4: ${refusal}` });
  });

  it("says a save refused for leaving out a piece with a held note in the API's own words, which name no piece", async () => {
    const refusal = "Nothing was saved: this save would remove a piece with a note that cannot be shown here. Reload the page to put it back.";
    saveLeaves({ saveError: refusal, saveErrorCode: "HELD_PIECE_OMITTED" });
    expect(await readyToSend("plan")).toEqual({ ready: false, stop: "held-note", because: `Not sent. ${refusal}` });
  });

  it("says when the layout is locked while the venue reviews it", async () => {
    saveLeaves({ saveError: "Layout is locked.", saveErrorCode: "CONFIG_LOCKED", reviewLockRefused: true });
    expect(await readyToSend("plan")).toEqual({ ready: false, stop: "locked", because: SAYS.locked });
  });

  it("never blames a save that has not failed", async () => {
    expect(await readyToSend("plan")).toEqual({ ready: false, stop: "unsaved", because: SAYS.unsaved });
  });

  it.each([true, false])("says nothing about a layout that has given way to another (its save answered %s)", async (saved) => {
    mocks.prepare.mockImplementationOnce(() => {
      useEditorStore.setState({ configId: "another-plan" });
      return Promise.resolve(saved);
    });
    expect(await readyToSend("plan")).toEqual({ ready: false, stop: null, because: null });
  });
});

describe("useSendPress", () => {
  /** A press that the save leaves as given, with what the button then says. */
  async function pressed(state: Partial<ReturnType<typeof useEditorStore.getState>>): Promise<{ readonly said: () => string | null }> {
    const { result } = renderHook(() => useSendPress(() => undefined));
    saveLeaves(state);
    await act(async () => { result.current.press("plan"); await Promise.resolve(); });
    return { said: () => result.current.stoppedBy };
  }

  it("holds what stopped a press until the next one, and runs on once the layout can go", async () => {
    const onReady = vi.fn();
    const { result } = renderHook(() => useSendPress(onReady));
    expect(result.current).toMatchObject({ preparing: false, stoppedBy: null });

    saveLeaves(FAILED);
    await act(async () => { result.current.press("plan"); await Promise.resolve(); });
    expect(result.current).toMatchObject({ preparing: false, stoppedBy: SAYS.failed });
    expect(onReady).not.toHaveBeenCalled();

    let answer: (ready: boolean) => void = () => undefined;
    mocks.prepare.mockReturnValueOnce(new Promise<boolean>((resolve) => { answer = resolve; }));
    act(() => { result.current.press("plan"); });
    // What stopped the last press is not said over this one.
    expect(result.current).toMatchObject({ preparing: true, stoppedBy: null });
    await act(async () => { answer(true); await Promise.resolve(); });
    expect(result.current).toMatchObject({ preparing: false, stoppedBy: null });
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it("takes one press at a time, whatever its button shows", async () => {
    const onReady = vi.fn();
    const { result } = renderHook(() => useSendPress(onReady));
    let answer: (ready: boolean) => void = () => undefined;
    mocks.prepare.mockReturnValueOnce(new Promise<boolean>((resolve) => { answer = resolve; }));
    act(() => { result.current.press("plan"); result.current.press("plan"); });
    act(() => { result.current.press("plan"); });
    expect(mocks.prepare).toHaveBeenCalledTimes(1);
    await act(async () => { answer(true); await Promise.resolve(); });
    expect(onReady).toHaveBeenCalledTimes(1);
    // And the next press, once that one is answered, goes.
    mocks.prepare.mockResolvedValueOnce(true);
    await act(async () => { result.current.press("plan"); await Promise.resolve(); });
    expect(mocks.prepare).toHaveBeenCalledTimes(2);
  });

  it("does not say it of the next layout opened", async () => {
    const { said } = await pressed(FAILED);
    expect(said()).toBe(SAYS.failed);
    act(() => { useEditorStore.setState({ configId: "another-plan" }); });
    expect(said()).toBeNull();
  });

  it("nor of the same layout once it has been opened again", async () => {
    const { said } = await pressed(FAILED);
    expect(said()).toBe(SAYS.failed);
    act(() => {
      useEditorStore.getState().reset();
      useEditorStore.setState({ configId: "plan", isPublicPreview: true, isOnline: true, ...FAILED });
    });
    expect(said()).toBeNull();
  });

  it("lets the words go once the device is back online, and does not bring them back for a later loss of connection with no press", async () => {
    const { said } = await pressed({ isOnline: false, saveError: null });
    expect(said()).toMatch(/^Not sent: you are offline\. /u);
    act(() => { useEditorStore.setState({ isOnline: true }); });
    expect(said()).toBeNull();
    act(() => { useEditorStore.setState({ isOnline: false }); });
    expect(said()).toBeNull();
  });

  it("lets them go once a clash is settled", async () => {
    const { said } = await pressed(CLASHED);
    expect(said()).toBe(SAYS.clashWithNoNotice);
    act(() => { useEditorStore.setState({ saveConflict: null, saveError: null, saveErrorCode: null }); });
    expect(said()).toBeNull();
  });

  // The words are read from the store as it is now, not as it was at the press.
  it("brings the choice back when it had been put away, with the press it stopped, since its words point there", async () => {
    const { result } = renderHook(() => useSendPress(() => undefined, IN_THE_PLANNER));
    saveLeaves({ ...CLASHED, putAwayConflict: CLASH });
    await act(async () => { result.current.press("plan"); await Promise.resolve(); });

    expect(result.current.stoppedBy).toBe(SAYS.clashBesideItsNotice);
    expect(useEditorStore.getState().putAwayConflict).toBeNull();
  });

  it("leaves a choice that was put away alone where the place has no notice to bring back", async () => {
    const { result } = renderHook(() => useSendPress(() => undefined));
    saveLeaves({ ...CLASHED, putAwayConflict: CLASH });
    await act(async () => { result.current.press("plan"); await Promise.resolve(); });

    expect(result.current.stoppedBy).toBe(SAYS.clashWithNoNotice);
    expect(useEditorStore.getState().putAwayConflict).toBe(CLASH);
  });

  it("says a clash once a save that had failed meets one, in place of sending again", async () => {
    const { said } = await pressed(FAILED);
    expect(said()).toBe(SAYS.failed);
    act(() => { useEditorStore.setState(CLASHED); });
    expect(said()).toBe(SAYS.clashWithNoNotice);
  });

  it("stops saying the changes are kept on this device once they are not", async () => {
    // As the store keeps a guest's plan; a private plan with nobody signed in has nowhere to keep them.
    useEditorStore.setState({ spaceId: "room", venueId: "venue", configRevision: 2 });
    const { said } = await pressed({ isOnline: false, saveError: null });
    expect(useEditorStore.getState().keptOnDevice).toBe(true);
    expect(said()).toBe(SAYS.offlineKept);

    act(() => { useEditorStore.setState({ isPublicPreview: false }); });
    expect(useEditorStore.getState().keptOnDevice).toBe(false);
    expect(said()).toBe(SAYS.offlineNotKept);
  });

  it("says a failed save once changes that were only unsaved have been refused", async () => {
    const { said } = await pressed({});
    expect(said()).toBe(SAYS.unsaved);
    act(() => { useEditorStore.setState(FAILED); });
    expect(said()).toBe(SAYS.failed);
  });

  it("keeps them while the changes are still unsaved, though the notice of the failed save has been put away, and lets them go once they are saved", async () => {
    const { said } = await pressed(FAILED);
    act(() => { useEditorStore.setState({ saveError: null, saveErrorCode: null }); });
    expect(said()).toBe(SAYS.failed);
    act(() => { useEditorStore.setState({ isDirty: false }); });
    expect(said()).toBeNull();
  });

  it("lets them go once a preview that began during the save has been left", async () => {
    const { result } = renderHook(() => useSendPress(() => undefined));
    mocks.prepare.mockImplementationOnce(() => { previewBegins(); return Promise.resolve(false); });
    await act(async () => { result.current.press("plan"); await Promise.resolve(); });
    expect(result.current.stoppedBy).toBe(SAYS.preview);
    act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
    expect(result.current.stoppedBy).toBeNull();
  });

  it("keeps the words about a save that threw until the next press, since nothing else answers for it", async () => {
    const { result } = renderHook(() => useSendPress(() => undefined));
    mocks.prepare.mockRejectedValueOnce(new Error("the page's own fault"));
    await act(async () => { result.current.press("plan"); await Promise.resolve(); });
    act(() => { useEditorStore.setState({ isDirty: false }); });
    expect(result.current.stoppedBy).toBe(SAYS.threw);
    mocks.prepare.mockResolvedValueOnce(true);
    await act(async () => { result.current.press("plan"); await Promise.resolve(); });
    expect(result.current.stoppedBy).toBeNull();
  });

  it("runs on in React's strict mode too, where the button is put up, taken down and put up again", async () => {
    const onReady = vi.fn();
    mocks.prepare.mockResolvedValueOnce(true);
    const { result } = renderHook(() => useSendPress(onReady), { wrapper: StrictMode });
    await act(async () => { result.current.press("plan"); await Promise.resolve(); });
    expect(result.current.preparing).toBe(false);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it("opens nothing once its button has left the page", async () => {
    const onReady = vi.fn();
    const { result, unmount } = renderHook(() => useSendPress(onReady));
    let answer: (ready: boolean) => void = () => undefined;
    mocks.prepare.mockReturnValueOnce(new Promise<boolean>((resolve) => { answer = resolve; }));
    act(() => { result.current.press("plan"); });
    unmount();
    await act(async () => { answer(true); await Promise.resolve(); });
    expect(onReady).not.toHaveBeenCalled();
  });
});
