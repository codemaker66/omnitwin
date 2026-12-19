import { StrictMode } from "react";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEditorStore, type EditorSaveConflict } from "../../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { readyToSend, useSendPress } from "../use-send-press.js";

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
  clash: "Not sent: this layout was changed in another tab. Reload the page to see that version, then send again.",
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

  it("names no one for a clash, which the planner cannot know, and says what its own notice says", async () => {
    saveLeaves(CLASHED);
    expect(await readyToSend("plan")).toEqual({ ready: false, stop: "clash", because: SAYS.clash });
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

  it.each(["NOTE_HELD", "HELD_PIECE_OMITTED"])("says a save refused for a held note in the refusal's own words, and offers no other try (%s)", async (code) => {
    saveLeaves({ saveError: "Clear the note you wrote on Table 4 before you save.", saveErrorCode: code });
    expect(await readyToSend("plan")).toEqual({ ready: false, stop: "held-note", because: "Not sent. Clear the note you wrote on Table 4 before you save." });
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
    expect(said()).toBe(SAYS.clash);
    act(() => { useEditorStore.setState({ saveConflict: null, saveError: null, saveErrorCode: null }); });
    expect(said()).toBeNull();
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
