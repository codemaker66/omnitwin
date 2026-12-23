import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SaveSendPanel } from "../SaveSendPanel.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";

const mocks = vi.hoisted(() => ({ prepare: vi.fn<(configId: string) => Promise<boolean>>() }));
vi.mock("../send-layout-flow.js", () => ({ prepareLayoutForGuestEnquiry: mocks.prepare }));
vi.mock("../GuestEnquiryModal.js", () => ({ GuestEnquiryModal: () => <div data-testid="enquiry-ready" /> }));
vi.mock("../../../hooks/use-media-query.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../hooks/use-media-query.js")>(),
  useIsNarrowViewport: () => false,
  useIsCoarsePointer: () => false,
}));

beforeEach(() => {
  mocks.prepare.mockReset();
  useEditorStore.getState().reset();
  useEditorStore.setState({ configId: "cfg-send", isPublicPreview: true });
  useEditorStore.getState().addObject("test-chair", 0, 0, 0);
});
afterEach(() => { cleanup(); useEditorStore.getState().reset(); useLayoutTimelinePreviewStore.getState().clear(); });

describe("SaveSendPanel", () => {
  it("offers a guest's draft to the events team", () => {
    render(<SaveSendPanel embedded />);
    expect(screen.getByRole("button", { name: "Send to Events Team" })).toBeTruthy();
  });

  // POST /public/enquiries accepts only a guest's draft (public preview), so the
  // button could only fail for a plan saved to an account; that plan goes to the
  // venue through its review instead (QoL E-01).
  it("is not offered for a plan saved to an account", () => {
    useEditorStore.setState({ isPublicPreview: false });
    render(<SaveSendPanel embedded />);
    expect(screen.queryByRole("button", { name: "Send to Events Team" })).toBeNull();
  });

  it("says beside the button why a layout did not go, and opens the form once it can", async () => {
    mocks.prepare.mockImplementationOnce(() => {
      useEditorStore.setState({ saveError: "Request failed (HTTP 503)." });
      return Promise.resolve(false);
    });
    render(<SaveSendPanel embedded />);
    // The region is there from the start, and says nothing.
    expect(screen.getByRole("alert").textContent).toBe("");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send to Events Team" })); await Promise.resolve(); });

    expect(screen.getByRole("alert").textContent).toBe("Not sent: your latest changes did not save. Send again to try once more.");
    expect(screen.queryByTestId("enquiry-ready")).toBeNull();

    mocks.prepare.mockResolvedValueOnce(true);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send to Events Team" })); await Promise.resolve(); });
    expect(screen.getByTestId("enquiry-ready")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("");
  });

  // The foot of the window under the button is not Send's: the planner's own notice of a failed save stands there,
  // and so does a schedule card. So the words stand over the button, and the column above is told to make room.
  it("stands its words over the button in the desk's corner, and tells the stylesheet their height for as long as they stand", async () => {
    const rise = (): string => document.documentElement.style.getPropertyValue("--send-words-rise");
    mocks.prepare.mockImplementationOnce(() => {
      useEditorStore.setState({ saveError: "Request failed (HTTP 503)." });
      return Promise.resolve(false);
    });
    render(<SaveSendPanel embedded />);
    expect(rise()).toBe("");
    const button = screen.getByRole("button", { name: "Send to Events Team" });
    await act(async () => { fireEvent.click(button); await Promise.resolve(); });

    const said = screen.getByRole("alert");
    expect(said.textContent).toBe("Not sent: your latest changes did not save. Send again to try once more.");
    // Over the button: before it in the column, which is anchored by its foot, so the button does not move.
    const column = [...(button.parentElement?.children ?? [])];
    expect(column.indexOf(said)).toBeGreaterThanOrEqual(0);
    expect(column.indexOf(said)).toBeLessThan(column.indexOf(button));
    expect(said.style.position).toBe("");
    // The words' height and a gap on each side of them. This page has no layout, so the height is nought.
    expect(rise()).toBe("16px");

    // Sent at the next press: the words go, and so does the room made for them.
    mocks.prepare.mockResolvedValueOnce(true);
    await act(async () => { fireEvent.click(button); await Promise.resolve(); });
    expect(screen.getByRole("alert").textContent).toBe("");
    expect(rise()).toBe("");
  });

  // The sentence for a failed save says to send again. That press takes the words away, and were the room to go with
  // them the switch and the panel above would drop and, a moment later, rise again under the pointer.
  it("keeps the room while the next press is under way, and lets it go only with an answer that needs none", async () => {
    const rise = (): string => document.documentElement.style.getPropertyValue("--send-words-rise");
    const settled = (): Promise<void> => new Promise((done) => { setTimeout(done, 0); });
    mocks.prepare.mockImplementationOnce(() => {
      useEditorStore.setState({ saveError: "Request failed (HTTP 503)." });
      return Promise.resolve(false);
    });
    render(<SaveSendPanel embedded />);
    const button = screen.getByRole("button", { name: "Send to Events Team" });
    await act(async () => { fireEvent.click(button); await settled(); });
    expect(rise()).toBe("16px");

    // Sent again, and the save's answer is held back: the words have gone with the press, and the room has not.
    let answer: (ready: boolean) => void = () => undefined;
    mocks.prepare.mockImplementationOnce(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    await act(async () => { fireEvent.click(button); await settled(); });
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("alert").textContent).toBe("");
    expect(rise()).toBe("16px");

    // It failed again: the same words in the same room.
    await act(async () => { answer(false); await settled(); });
    expect(screen.getByRole("alert").textContent).toBe("Not sent: your latest changes did not save. Send again to try once more.");
    expect(rise()).toBe("16px");

    // And once it goes through, the form opens and the room is given back.
    mocks.prepare.mockResolvedValueOnce(true);
    await act(async () => { fireEvent.click(button); await settled(); });
    expect(screen.getByTestId("enquiry-ready")).toBeTruthy();
    expect(rise()).toBe("");
  });

  // A disabled button that has the keyboard drops it. While a send is being prepared the button is only said to be
  // disabled, so that whoever pressed Enter on it still has the keyboard there when its words say to send again.
  // The test page does not drop focus from a button that becomes disabled, as a browser does: what tells this change
  // from the one before here is aria-disabled present and disabled absent, and the focus lines guard against a
  // remount. The browser's own behaviour is read by the lab's journey, which presses Enter on the key.
  it("keeps the keyboard on the button while a send is being prepared, and lets only one press through", async () => {
    let answer: (ready: boolean) => void = () => undefined;
    mocks.prepare.mockImplementationOnce(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    render(<SaveSendPanel embedded />);
    const button = screen.getByRole("button", { name: "Send to Events Team" });
    act(() => { button.focus(); });
    await act(async () => { fireEvent.click(button); await Promise.resolve(); });

    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(button);
    // The button keeps its name; what it is doing is said beside it.
    expect(screen.getByTestId("send-working").textContent).toBe("Preparing layout");
    await act(async () => { fireEvent.click(button); await Promise.resolve(); });
    expect(mocks.prepare).toHaveBeenCalledTimes(1);

    await act(async () => { answer(false); await Promise.resolve(); });
    expect(button.getAttribute("aria-disabled")).toBeNull();
    expect(screen.getByTestId("send-working").textContent).toBe("");
    expect(document.activeElement).toBe(button);
  });

  // Nothing is being worked on during a preview, so the button is switched off then, and says why.
  it("is switched off, with its reason, while a room timeline preview shows, and back again after", () => {
    render(<SaveSendPanel embedded />);
    const button = screen.getByRole("button", { name: "Send to Events Team" });
    expect(button.hasAttribute("disabled")).toBe(false);

    act(() => { useLayoutTimelinePreviewStore.setState({ mode: "unavailable" }); });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.getAttribute("title")).toBe("Exit the room timeline preview before sending this saved plan.");
    fireEvent.click(button);
    expect(mocks.prepare).not.toHaveBeenCalled();

    act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
    expect(button.hasAttribute("disabled")).toBe(false);
  });

  // The hook lets go of its guard the moment the answer comes, a moment before the page draws it. A switched-off
  // button used to cover that moment: a press in it never reached the handler.
  it("lets no second press through in the moment between the answer and the page showing it", async () => {
    let answer: (ready: boolean) => void = () => undefined;
    mocks.prepare.mockImplementationOnce(() => new Promise<boolean>((resolve) => { answer = resolve; }));
    mocks.prepare.mockImplementationOnce(() => new Promise<boolean>(() => undefined));
    render(<SaveSendPanel embedded />);
    const button = screen.getByRole("button", { name: "Send to Events Team" });
    await act(async () => { fireEvent.click(button); await Promise.resolve(); });
    expect(button.getAttribute("aria-disabled")).toBe("true");

    // The answer comes, the hook lets go of its guard, and a press follows before the page has been drawn again.
    await act(async () => {
      answer(false);
      await new Promise((resolve) => { setTimeout(resolve, 0); });
      fireEvent.click(button);
    });

    expect(mocks.prepare).toHaveBeenCalledTimes(1);
  });

  it("asks for no room on a first press that is still under way", async () => {
    const rise = (): string => document.documentElement.style.getPropertyValue("--send-words-rise");
    mocks.prepare.mockImplementationOnce(() => new Promise<boolean>(() => undefined));
    render(<SaveSendPanel embedded />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send to Events Team" })); await Promise.resolve(); });
    expect(screen.getByRole("button", { name: "Send to Events Team" }).getAttribute("aria-busy")).toBe("true");
    expect(rise()).toBe("");
  });

  it("takes back the room it asked for when the panel leaves the page with its words still standing", async () => {
    const rise = (): string => document.documentElement.style.getPropertyValue("--send-words-rise");
    mocks.prepare.mockImplementationOnce(() => {
      useEditorStore.setState({ saveError: "Request failed (HTTP 503)." });
      return Promise.resolve(false);
    });
    const { unmount } = render(<SaveSendPanel embedded />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send to Events Team" })); await Promise.resolve(); });
    expect(rise()).toBe("16px");
    unmount();
    expect(rise()).toBe("");
  });

  // The desk's corner stands in a planner whose notice asks which version goes on, which is what settles a clash.
  it("points to the choice between versions when a clash stopped it", async () => {
    mocks.prepare.mockImplementationOnce(() => {
      useEditorStore.setState({
        saveConflict: { expectedRevision: 2, currentRevision: 3, message: "Layout changed on the server. Reload before saving again.", changedBy: null, changedAt: null, byYou: false, theirChange: null },
        saveError: "This layout changed in another tab. Reload the server copy before saving again.", saveErrorCode: "REVISION_CONFLICT",
      });
      return Promise.resolve(false);
    });
    render(<SaveSendPanel embedded />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send to Events Team" })); await Promise.resolve(); });
    expect(screen.getByRole("alert").textContent).toBe("Not sent: this layout was changed in another tab. Choose which version to keep, then send again.");
  });

  it("measures the room again when the words wrap again, as the window changes the column's width", async () => {
    const rise = (): string => document.documentElement.style.getPropertyValue("--send-words-rise");
    const watching: (() => void)[] = [];
    vi.stubGlobal("ResizeObserver", class {
      constructor(heard: () => void) { watching.push(heard); }
      observe(): void { return undefined; }
      disconnect(): void { return undefined; }
    });
    try {
      mocks.prepare.mockImplementationOnce(() => {
        useEditorStore.setState({ saveError: "Request failed (HTTP 503)." });
        return Promise.resolve(false);
      });
      render(<SaveSendPanel embedded />);
      await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send to Events Team" })); await Promise.resolve(); });
      expect(rise()).toBe("16px");

      // Three lines where there was one.
      Object.defineProperty(screen.getByRole("alert"), "offsetHeight", { configurable: true, value: 54 });
      act(() => { for (const heard of watching) heard(); });
      expect(rise()).toBe("70px");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // The 2D plan's panel floats, with no corner of the desk around it: the words go under its button and ask the
  // stylesheet for no room.
  it("says it under the button in the 2D plan's floating panel, and asks for no room there", async () => {
    mocks.prepare.mockImplementationOnce(() => {
      useEditorStore.setState({ saveError: "Request failed (HTTP 503)." });
      return Promise.resolve(false);
    });
    render(<SaveSendPanel />);
    const button = screen.getByRole("button", { name: "Send to Events Team" });
    await act(async () => { fireEvent.click(button); await Promise.resolve(); });

    const said = screen.getByRole("alert");
    expect(said.textContent).toBe("Not sent: your latest changes did not save. Send again to try once more.");
    expect(button.compareDocumentPosition(said) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(document.documentElement.style.getPropertyValue("--send-words-rise")).toBe("");
  });

  it("is not offered before anything is placed", () => {
    useEditorStore.setState({ objects: [] });
    render(<SaveSendPanel embedded />);
    expect(screen.queryByRole("button", { name: "Send to Events Team" })).toBeNull();
  });

  // A button that is busy is no longer switched off, so the planner's press spring (a small shrink under the finger)
  // would answer a press that does nothing: the rule leaves out what says it cannot be pressed.
  it("leaves a button that says it cannot be pressed out of the planner's press spring", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../../../App.css"), "utf8").replace(/\r\n/gu, "\n");
    expect(css).toContain('.venviewer-planner-shell button:not(:disabled):not([aria-disabled="true"]):active,');
    expect(css).toContain('.venviewer-planner-shell button:not(:disabled):not([aria-disabled="true"]),');
  });
});
