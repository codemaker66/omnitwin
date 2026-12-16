import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SaveClashNotice } from "../SaveClashNotice.js";
import { getCatalogueItemBySlug } from "../../../lib/catalogue.js";
import { goToSaveClash } from "../../../lib/save-clash.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useEditorStore, type EditorObject, type EditorSaveConflict } from "../../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";

// A save that met someone else's change leaves a choice to the person. Today's
// planner used to offer Reload alone, which threw their own work away.

const ELAINES: EditorSaveConflict = {
  expectedRevision: 2, currentRevision: 3, message: "Layout changed on the server. Reload before saving again.",
  changedBy: { userId: "user-elaine", name: "Elaine" }, changedAt: new Date("2026-10-20T20:58:00.000Z"), byYou: false,
  theirChange: { moved: [{ noun: "table", label: "Table 3" }], added: [], removed: [], restyled: [] },
};

const original = { keepMine: useEditorStore.getState().keepMine, showTheirVersion: useEditorStore.getState().showTheirVersion };
const keepMine = vi.fn<typeof original.keepMine>();
const showTheirVersion = vi.fn<typeof original.showTheirVersion>();

/** The choice open in front of the person, as a refused save leaves it. */
function clash(conflict: EditorSaveConflict = ELAINES): void {
  useEditorStore.setState({
    configId: "plan", isDirty: true, saveConflict: conflict,
    saveError: "This layout changed in another tab. Reload the server copy before saving again.", saveErrorCode: "REVISION_CONFLICT",
  });
}

const notice = (): HTMLElement => screen.getByRole("region", { name: /changed/u });
const button = (name: string): HTMLElement => within(notice()).getByRole("button", { name });

beforeEach(() => {
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.getState().reset();
  keepMine.mockReset().mockResolvedValue(true);
  showTheirVersion.mockReset().mockResolvedValue(true);
  useEditorStore.setState({ keepMine, showTheirVersion });
  useAuthStore.setState({ isAuthenticated: true, isLoading: false });
});

afterEach(() => {
  cleanup();
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.setState(original);
  useEditorStore.getState().reset();
  useAuthStore.getState().setUser(null);
});

describe("SaveClashNotice", () => {
  it("says who changed the layout, when and how, and what each choice does", () => {
    clash();
    render(<SaveClashNotice />);
    expect(within(notice()).getByRole("heading").textContent).toBe("Elaine changed this layout at 21:58.");
    expect(notice().textContent).toContain("Elaine moved Table 3. Look at that version first if you like: Undo brings yours back. Keeping yours replaces it.");
    expect(within(notice()).getAllByRole("button").map((one) => one.textContent)).toEqual(["Show Elaine's version", "Keep mine", "Not now"]);
    // The old words asked for a reload, and counted revisions.
    expect(notice().textContent).not.toMatch(/reload|revision|server/iu);
  });

  it("is not there while nothing waits to be chosen", () => {
    const { container } = render(<SaveClashNotice />);
    expect(container.textContent).toBe("");
  });

  it.each([
    ["Show Elaine's version", showTheirVersion, keepMine, "Opening…"],
    ["Keep mine", keepMine, showTheirVersion, "Saving…"],
  ] as const)("does what %s says once, as the person is signed in, and shows that it is under way", async (name, asked, other, working) => {
    let answer: (done: boolean) => void = () => undefined;
    asked.mockReturnValueOnce(new Promise<boolean>((resolve) => { answer = resolve; }));
    clash();
    render(<SaveClashNotice />);

    fireEvent.click(button(name));

    expect(asked).toHaveBeenCalledExactlyOnceWith(true);
    const busy = button(working);
    expect(busy.querySelector("[data-activity-indicator]")).not.toBeNull();
    for (const one of within(notice()).getAllByRole("button")) expect(one.hasAttribute("disabled")).toBe(true);
    fireEvent.click(busy);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();

    // Not carried out: the choice is still there to be made.
    await act(async () => { answer(false); await Promise.resolve(); });
    expect(button(name).hasAttribute("disabled")).toBe(false);
  });

  it("asks as a guest when nobody is signed in", () => {
    useAuthStore.setState({ isAuthenticated: false });
    clash();
    render(<SaveClashNotice />);
    fireEvent.click(button("Keep mine"));
    expect(keepMine).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("says why the last try did not go through, above the choice", () => {
    clash();
    render(<SaveClashNotice />);
    expect(within(notice()).queryByRole("alert")).toBeNull();

    act(() => { useEditorStore.setState({ saveError: "The newer version could not be read, so yours is still open. Try again.", saveErrorCode: null }); });

    expect(within(notice()).getByRole("alert").textContent).toBe("The newer version could not be read, so yours is still open. Try again.");
    expect(button("Show Elaine's version")).toBeTruthy();
  });

  it("names the piece when keeping mine was refused over a note that cannot be shown here", () => {
    const refusal = "A note on this plan cannot be changed from here, and this save tried to change it. Clear the note you wrote on that piece.";
    const table: EditorObject = {
      id: "t3", assetDefinitionId: getCatalogueItemBySlug("round-table-6ft-white")?.id ?? "missing-round", label: "Table 3", notes: "TEST ONLY typed over",
      positionX: 0, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0,
      clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null,
    };
    clash();
    useEditorStore.setState({
      isPublicPreview: true, notesIncluded: false, objects: [table], baseObjects: [{ ...table, notes: "", noteHeld: true }],
      saveError: refusal, saveErrorCode: "NOTE_HELD",
    });
    render(<SaveClashNotice />);
    expect(within(notice()).getByRole("alert").textContent).toBe(`Table 3: ${refusal}`);
    expect(button("Keep mine")).toBeTruthy();
  });

  it("goes away for now without settling anything, and comes back when asked for, with the keyboard on it", async () => {
    clash();
    render(<SaveClashNotice />);
    fireEvent.click(button("Not now"));
    expect(screen.queryByRole("region")).toBeNull();
    expect(useEditorStore.getState().saveConflict).toBe(ELAINES);
    expect(keepMine).not.toHaveBeenCalled();
    expect(showTheirVersion).not.toHaveBeenCalled();

    act(() => { goToSaveClash(); });

    expect(notice()).toBeTruthy();
    await waitFor(() => { expect(document.activeElement).toBe(notice()); });
  });

  it("comes back by itself for another version than the one that was put away", () => {
    clash();
    render(<SaveClashNotice />);
    fireEvent.click(button("Not now"));
    act(() => { useEditorStore.setState({ saveConflict: { ...ELAINES, currentRevision: 4, changedBy: null, changedAt: null } }); });
    expect(within(notice()).getByRole("heading").textContent).toBe("This layout was changed elsewhere.");
  });

  it("offers neither choice while a phase of the event is being previewed, and says what to do first", () => {
    useLayoutTimelinePreviewStore.getState().showScheduleGap("No room phase is scheduled now.");
    clash();
    render(<SaveClashNotice />);
    for (const name of ["Show Elaine's version", "Keep mine"]) {
      expect(button(name).hasAttribute("disabled")).toBe(true);
      fireEvent.click(button(name));
    }
    expect(keepMine).not.toHaveBeenCalled();
    expect(showTheirVersion).not.toHaveBeenCalled();
    expect(notice().textContent).toContain("Close the preview of the event's phases first.");

    act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
    expect(button("Keep mine").hasAttribute("disabled")).toBe(false);
  });
});
