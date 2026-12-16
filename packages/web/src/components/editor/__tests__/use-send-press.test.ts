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

const CLASH: EditorSaveConflict = {
  expectedRevision: 2, currentRevision: 3, message: "Layout changed on the server. Reload before saving again.",
  changedBy: null, changedAt: null, byYou: false, theirChange: null,
};

beforeEach(() => {
  mocks.prepare.mockReset().mockResolvedValue(false);
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.getState().reset();
  useEditorStore.setState({ configId: "plan", isPublicPreview: true, isOnline: true, isDirty: true });
});

afterEach(() => {
  cleanup();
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

describe("readyToSend", () => {
  it("is ready once the layout on the server is the one on screen", async () => {
    mocks.prepare.mockResolvedValueOnce(true);
    expect(await readyToSend("plan")).toEqual({ ready: true });
    expect(mocks.prepare).toHaveBeenCalledExactlyOnceWith("plan");
  });

  it("says that the last changes could not be saved, whatever the server's own words", async () => {
    saveLeaves({ saveError: "Request failed (HTTP 503).", saveErrorCode: "UNKNOWN" });
    expect(await readyToSend("plan")).toEqual({ ready: false, because: "Not sent yet: your last changes could not be saved. Send again once they are." });
  });

  it("says so when the save threw instead of answering", async () => {
    mocks.prepare.mockRejectedValueOnce(new Error("the page's own fault"));
    const answer = await readyToSend("plan");
    expect(answer).toMatchObject({ ready: false });
    expect(answer.ready ? null : answer.because).toMatch(/^Not sent yet: /u);
  });

  it("says when someone else's change came first, before anything else that is true", async () => {
    saveLeaves({ saveConflict: CLASH, saveError: "This layout changed in another tab. Reload the server copy before saving again.", saveErrorCode: "REVISION_CONFLICT", isOnline: false });
    expect(await readyToSend("plan")).toEqual({ ready: false, because: "Not sent yet: someone else's change to this layout was saved first. Settle that, then send again." });
  });

  // The save line says where the work is only when it knows; so does this.
  it.each([
    [true, "Not sent yet: you are offline. Your changes are kept on this device. Send again once you are back online."],
    [false, "Not sent yet: you are offline. Keep this page open, and send again once you are back online."],
  ])("says when the device is offline, and where the changes are (kept on it: %s)", async (keptOnDevice, words) => {
    // As the store does for a guest's plan; a signed-out private plan has nowhere to keep them.
    useEditorStore.setState(keptOnDevice ? { spaceId: "room", venueId: "venue", configRevision: 2 } : { isPublicPreview: false });
    saveLeaves({ isOnline: false, saveError: null });
    expect(await readyToSend("plan")).toEqual({ ready: false, because: words });
    expect(useEditorStore.getState().keptOnDevice).toBe(keptOnDevice);
  });

  it("says to leave the preview when one began meanwhile", async () => {
    mocks.prepare.mockImplementationOnce(() => {
      useLayoutTimelinePreviewStore.getState().showScheduleGap("No room phase is scheduled now.");
      return Promise.resolve(false);
    });
    expect(await readyToSend("plan")).toEqual({ ready: false, because: "Not sent yet: leave the preview first, then send again." });
  });

  it("never blames a save that has not failed", async () => {
    expect(await readyToSend("plan")).toEqual({ ready: false, because: "Not sent yet: your last changes are still being saved. Send again in a moment." });
  });

  it.each([true, false])("says nothing about a layout that has given way to another (its save answered %s)", async (saved) => {
    mocks.prepare.mockImplementationOnce(() => {
      useEditorStore.setState({ configId: "another-plan" });
      return Promise.resolve(saved);
    });
    expect(await readyToSend("plan")).toEqual({ ready: false, because: null });
  });
});

describe("useSendPress", () => {
  const COULD_NOT = "Not sent yet: your last changes could not be saved. Send again once they are.";

  it("holds what stopped a press until the next one, and runs on once the layout can go", async () => {
    const onReady = vi.fn();
    const { result } = renderHook(() => useSendPress(onReady));
    expect(result.current).toMatchObject({ preparing: false, stoppedBy: null });

    saveLeaves({ saveError: "Request failed (HTTP 503)." });
    await act(async () => { result.current.press("plan"); await Promise.resolve(); });
    expect(result.current).toMatchObject({ preparing: false, stoppedBy: COULD_NOT });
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

  it("does not say it of the next layout opened", async () => {
    const { result } = renderHook(() => useSendPress(() => undefined));
    saveLeaves({ saveError: "Request failed (HTTP 503)." });
    await act(async () => { result.current.press("plan"); await Promise.resolve(); });
    expect(result.current.stoppedBy).toBe(COULD_NOT);
    act(() => { useEditorStore.setState({ configId: "another-plan" }); });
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
