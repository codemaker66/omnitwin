import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MobilePlannerTopBar } from "../MobilePlannerTopBar.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { openLayoutEventKind, resetEventKindQuestionForTesting, useEventKindQuestion } from "../../../lib/event-kind-record.js";

const mocks = vi.hoisted(() => ({ prepare: vi.fn(), listLinks: vi.fn() }));
vi.mock("../send-layout-flow.js", () => ({ prepareLayoutForGuestEnquiry: mocks.prepare }));
// The sheet's view-only links read the plan's working links; no network here.
vi.mock("../../../api/plan-view.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../../api/plan-view.js")>(),
  listPlanViewLinks: mocks.listLinks,
}));
vi.mock("../GuestEnquiryModal.js", () => ({ GuestEnquiryModal: () => <div data-testid="enquiry-ready" /> }));

beforeEach(() => {
  mocks.prepare.mockReset();
  mocks.listLinks.mockReset();
  mocks.listLinks.mockResolvedValue([]);
  useEditorStore.getState().reset();
  useEditorStore.setState({ configId: "cfg-activity", isPublicPreview: true });
  useAuthStore.getState().logout();
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.getState().addObject("test-chair", 0, 0, 0);
});
afterEach(() => { cleanup(); useEditorStore.getState().reset(); });

describe("MobilePlannerTopBar activity", () => {
  it("follows the browser offline and back through the shared online status", () => {
    const setBrowserOnline = (online: boolean): void => {
      Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
      window.dispatchEvent(new Event(online ? "online" : "offline"));
    };
    try {
      render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
      expect(screen.getByRole("status").textContent).not.toMatch(/Offline/u);
      act(() => { setBrowserOnline(false); });
      expect(screen.getByRole("status").textContent).toMatch(/Offline/u);
      act(() => { setBrowserOnline(true); });
      expect(screen.getByRole("status").textContent).not.toMatch(/Offline/u);
    } finally {
      setBrowserOnline(true);
    }
  });

  it("replaces save activity with the real error control after failure", () => {
    useEditorStore.setState({ isSaving: true });
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    expect(screen.getByRole("status").querySelector("[data-activity-indicator]")).not.toBeNull();
    act(() => { useEditorStore.setState({ isSaving: false, saveError: "Connection lost" }); });
    expect(screen.getByRole("button", { name: "Save failed - retry" }).querySelector("[data-activity-indicator]")).toBeNull();
  });

  // A save refused over a note this browser is not shown (409 NOTE_HELD): the
  // same save meets the same refusal, so the phone's bar offers no retry. It
  // has no room for the API's sentence, which the save notice below it shows.
  it.each([
    ["NOTE_HELD", "A note on this plan cannot be changed from here, and this save tried to change it. Clear the note you wrote on that piece."],
    ["HELD_PIECE_OMITTED", "Nothing was saved: this save would remove a piece with a note that cannot be shown here. Reload the page to put it back."],
  ])("offers no retry for a save refused over a held note (%s)", (code, refusal) => {
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    act(() => {
      useEditorStore.setState({ isSaving: false, isDirty: true, saveErrorCode: code, saveError: refusal });
    });
    expect(screen.queryByRole("button", { name: /retry/iu })).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("Unsaved changes");
  });

  // The phone has no room header, and the save notice that shows the reason is inserted already holding it, which
  // screen readers do not reliably announce. A polite region that stays in the bar carries the sentence the notice
  // shows (delta review of #388 at 713dc3f1, C5).
  it.each([
    ["NOTE_HELD", "A note on this plan cannot be changed from here, and this save tried to change it. Clear the note you wrote on that piece."],
    ["HELD_PIECE_OMITTED", "Nothing was saved: this save would remove a piece with a note that cannot be shown here. Reload the page to put it back."],
  ])("says the refusal in a polite region that was there before it came (%s)", (code, refusal) => {
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    const region = screen.getByTestId("mobile-planner-save-refusal");
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.textContent).toBe("");

    act(() => { useEditorStore.setState({ isSaving: false, isDirty: true, saveErrorCode: code, saveError: refusal }); });
    expect(screen.getByTestId("mobile-planner-save-refusal")).toBe(region);
    expect(region.textContent).toBe(refusal);

    // Any other failure has its own control and words; the region says nothing of it.
    act(() => { useEditorStore.setState({ saveError: "Connection lost", saveErrorCode: "NETWORK_ERROR" }); });
    expect(region.textContent).toBe("");
  });

  // The same holds of a save clash: its notice comes into the page already holding its words.
  it("says a save clash in that region for as long as the choice waits, and again when it comes back", () => {
    const clash = {
      expectedRevision: 2, currentRevision: 3, message: "Layout changed on the server. Reload before saving again.",
      changedBy: { userId: "user-colleague", name: "TEST ONLY Colleague" }, changedAt: new Date("2026-10-20T20:58:00.000Z"), byYou: false, theirChange: null,
    };
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    const region = screen.getByTestId("mobile-planner-save-refusal");
    act(() => { useEditorStore.setState({ isDirty: true, saveConflict: clash, saveError: "This layout changed in another tab.", saveErrorCode: "REVISION_CONFLICT" }); });
    expect(screen.getByTestId("mobile-planner-save-refusal")).toBe(region);
    expect(region.textContent).toBe("TEST ONLY Colleague changed this layout at 21:58.");

    // Their version is open, and nothing waits; Undo brings the choice back.
    act(() => { useEditorStore.setState({ isDirty: false, saveConflict: null, saveError: null, saveErrorCode: null }); });
    expect(region.textContent).toBe("");
    act(() => { useEditorStore.setState({ isDirty: true, saveConflict: { ...clash, changedBy: null, changedAt: null }, saveErrorCode: "REVISION_CONFLICT" }); });
    expect(region.textContent).toBe("This layout was changed elsewhere.");
  });

  // A refused clear of a note leaves nothing unsaved while its notice stands,
  // and the saves made since land (ruling R1(b) on #388): the bar never says
  // the layout saved until the person dismisses it (delta review at 33a8e0ad, T3).
  it("never says the layout saved while a refused clear's notice stands, across a save that lands", () => {
    const refusedClear = "Table 7's note was not removed: it was changed somewhere else, and that note cannot be shown here.";
    const cleared = useEditorStore.getState().objects[0]?.id ?? "";
    useEditorStore.setState({
      isDirty: false, isSaving: false, lastSavedAt: new Date(Date.now() - 60_000),
      saveError: refusedClear, saveErrorCode: "NOTE_HELD", noteClearsRefused: [cleared],
    });
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    const status = screen.getByRole("status");
    const seen = [status.textContent ?? ""];
    const observer = new MutationObserver(() => { seen.push(status.textContent ?? ""); });
    observer.observe(status, { subtree: true, childList: true, characterData: true });

    // A save of other work goes out and lands; the clear's notice stands, as the store keeps it.
    act(() => { useEditorStore.setState({ isSaving: true }); });
    act(() => { useEditorStore.setState({ isSaving: false, lastSavedAt: new Date() }); });
    observer.disconnect();
    expect(seen.filter((text) => /saved/iu.test(text) && !/unsaved/iu.test(text))).toEqual([]);
    expect(status.textContent).toBe("Unsaved changes");

    act(() => { useEditorStore.getState().dismissRefusedClears(); });
    expect(screen.getByRole("status").textContent).toBe("Layout saved");
  });

  it.each(["ready", "blocked", "error"] as const)("stops send activity when preparation is %s", async outcome => {
    let resolveRequest: ((value: boolean) => void) | undefined;
    let rejectRequest: ((error: Error) => void) | undefined;
    const pending = new Promise<boolean>((resolve, reject) => { resolveRequest = resolve; rejectRequest = reject; });
    mocks.prepare.mockReturnValueOnce(pending);
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    const send = screen.getByRole("button", { name: "Send to Events Team" });
    act(() => { send.focus(); });
    fireEvent.click(send);
    expect(send.querySelector("[data-activity-indicator]")).not.toBeNull();
    // Said to be disabled, not disabled: a disabled button that has the keyboard drops it. One press goes through.
    expect(send.getAttribute("aria-disabled")).toBe("true");
    expect(send.getAttribute("aria-busy")).toBe("true");
    expect(send).toHaveProperty("disabled", false);
    expect(document.activeElement).toBe(send);
    // The button keeps its name; what it is doing is said beside it.
    expect(screen.getByTestId("send-working").textContent).toBe("Preparing layout");
    fireEvent.click(send);
    await act(async () => {
      if (outcome === "error") rejectRequest?.(new Error("Preparation failed"));
      else resolveRequest?.(outcome === "ready");
      await pending.catch(() => undefined);
    });
    expect(send.querySelector("[data-activity-indicator]")).toBeNull();
    expect(send.getAttribute("aria-disabled")).toBeNull();
    expect(send.getAttribute("aria-busy")).toBe("false");
    expect(screen.getByTestId("send-working").textContent).toBe("");
    expect(send).toHaveProperty("disabled", false);
    expect(mocks.prepare).toHaveBeenCalledTimes(1);
    if (outcome === "ready") expect(screen.getByTestId("enquiry-ready")).toBeTruthy();
    else expect(screen.queryByTestId("enquiry-ready")).toBeNull();
  });
});

describe("MobilePlannerTopBar send during a room timeline preview", () => {
  // Nothing is being worked on during a preview, so the button is switched off then, and says why.
  it("is switched off, with its reason, while the preview shows, and back again after", () => {
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    const send = screen.getByRole("button", { name: "Send to Events Team" });
    expect(send).toHaveProperty("disabled", false);

    act(() => { useLayoutTimelinePreviewStore.setState({ mode: "unavailable" }); });
    expect(send).toHaveProperty("disabled", true);
    expect(send.getAttribute("title")).toBe("Exit the room timeline preview before sending this saved plan.");
    fireEvent.click(send);
    expect(mocks.prepare).not.toHaveBeenCalled();

    act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
    expect(send).toHaveProperty("disabled", false);
  });
});

describe("MobilePlannerTopBar when the layout is not ready to send", () => {
  // The phone's bar stands in a planner whose notice asks which version goes on, which is what settles a clash.
  it("points to the choice between versions when a clash stopped it", async () => {
    mocks.prepare.mockImplementationOnce(() => {
      useEditorStore.setState({
        saveConflict: { expectedRevision: 2, currentRevision: 3, message: "Layout changed on the server. Reload before saving again.", changedBy: null, changedAt: null, byYou: false, theirChange: null },
        saveError: "This layout changed in another tab. Reload the server copy before saving again.", saveErrorCode: "REVISION_CONFLICT",
      });
      return Promise.resolve(false);
    });
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send to Events Team" })); await Promise.resolve(); });
    expect(screen.getByRole("alert").textContent).toBe("Not sent: this layout was changed in another tab. Choose which version to keep, then send again.");
  });

  it("says under its buttons why the layout did not go, and opens the form once it can", async () => {
    mocks.prepare.mockImplementationOnce(() => {
      useEditorStore.setState({ saveError: "Request failed (HTTP 503)." });
      return Promise.resolve(false);
    });
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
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
});

// Fix-first item 11: phones have no Share lens, so a guest plan offers its PDF
// and a view-only link beside Send. The sheet is real; only requests are stubbed.
describe("MobilePlannerTopBar plan as a PDF", () => {
  it("offers a guest plan as a PDF in a labelled sheet, and closes on Escape", () => {
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    const open = screen.getByRole("button", { name: "Send your plan" });
    expect(open.getAttribute("aria-haspopup")).toBe("dialog");
    expect(screen.getByRole("button", { name: "Send to Events Team" })).toBeTruthy();

    fireEvent.click(open);
    const sheet = screen.getByRole("dialog", { name: "Send your plan" });
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect(sheet.textContent).toMatch(/no prices/u);
    expect(sheet.textContent).toMatch(/drawn by a visitor and not reviewed by the venue/u);
    expect(screen.getByTestId("visitor-pdf-prepare").textContent).toBe("Prepare the PDF");
    // Beside the PDF, the same plan as a view-only link (as on the Share lens).
    expect(screen.getByTestId("visitor-link-make").textContent).toBe("Copy a view-only link");
    expect(mocks.prepare).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "Send your plan" })).toBeNull();
  });

  it("closes when the backdrop is tapped but not when the sheet is", () => {
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Send your plan" }));
    fireEvent.click(screen.getByRole("dialog", { name: "Send your plan" }));
    expect(screen.getByRole("dialog", { name: "Send your plan" })).toBeTruthy();
    fireEvent.click(screen.getByTestId("visitor-pdf-sheet-backdrop"));
    expect(screen.queryByRole("dialog", { name: "Send your plan" })).toBeNull();
  });

  it("is not offered for a plan saved to an account", () => {
    useEditorStore.setState({ isPublicPreview: false });
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Send your plan" })).toBeNull();
  });

  // The guest enquiry route accepts only a guest's draft (public preview); a plan
  // saved to an account goes to the venue through its review instead (QoL E-01).
  it("does not offer the guest enquiry for a plan saved to an account", () => {
    useEditorStore.setState({ isPublicPreview: false });
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Send to Events Team" })).toBeNull();
  });

  it("is not offered before anything is placed", () => {
    useEditorStore.setState({ objects: [] });
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Send your plan" })).toBeNull();
  });

  it("waits for the room timeline preview to end", () => {
    useLayoutTimelinePreviewStore.setState({ mode: "unavailable" });
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    const open = screen.getByRole("button", { name: "Send your plan" });
    expect(open).toHaveProperty("disabled", true);
    fireEvent.click(open);
    expect(screen.queryByRole("dialog", { name: "Send your plan" })).toBeNull();
  });
});

describe("MobilePlannerTopBar identity", () => {
  const RECEPTION = {
    id: "space-reception", venueId: "venue", name: "Reception Room", slug: "reception-room",
    widthM: "13.4", lengthM: "11.2", heightM: "3.2", floorPlanOutline: [],
  };

  it("shows the room and layout the server actually returned", () => {
    useEditorStore.setState({ space: RECEPTION, configId: "cfg-ceilidh", configName: "Ceilidh long tables" });
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    expect(screen.getByTestId("mobile-planner-room-name").textContent).toBe("Reception Room");
    expect(screen.getByTestId("mobile-planner-layout-name").textContent).toBe("Ceilidh long tables");
  });

  it("never guesses the flagship's names while the room or layout is still loading", () => {
    useEditorStore.setState({ space: null, configId: "cfg-loading", configName: null });
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    expect(screen.queryByText("Grand Hall")).toBeNull();
    expect(screen.queryByText("Banquet Draft")).toBeNull();
    expect(screen.getByTestId("mobile-planner-room-name").textContent).toBe("Loading room…");
    expect(screen.getByTestId("mobile-planner-layout-name").textContent).toBe("Loading layout…");
  });

  it("calls a draft that has never been saved what it is", () => {
    useEditorStore.setState({ space: RECEPTION, configId: null, configName: null });
    render(<MobilePlannerTopBar mode="3d" onModeChange={vi.fn()} />);
    expect(screen.getByTestId("mobile-planner-layout-name").textContent).toBe("Unsaved layout");
  });

  it("names the event in the 2D plan as in 3D, and the name opens a change there (T-674)", () => {
    resetEventKindQuestionForTesting();
    openLayoutEventKind({ configId: "cfg-activity", isPublicPreview: false, search: "", metadata: { eventKind: "wedding" }, floorEmptyAtOpen: false });
    render(<MobilePlannerTopBar mode="2d" onModeChange={vi.fn()} />);
    const name = screen.getByRole("button", { name: "The event: Wedding. Change it" });
    expect(name.classList.contains("is-phone")).toBe(true);
    fireEvent.click(name);
    expect(useEventKindQuestion.getState().changing).toBe(true);
    resetEventKindQuestionForTesting();
  });
});
