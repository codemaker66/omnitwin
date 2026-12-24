import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { getCatalogueItemBySlug } from "../lib/catalogue.js";
import { SaveErrorToast } from "../pages/EditorPage.js";
import { useEditorStore, type EditorObject } from "../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../stores/layout-timeline-preview-store.js";

beforeEach(() => {
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.getState().reset();
});

afterEach(() => {
  cleanup();
  useLayoutTimelinePreviewStore.getState().clear();
  useEditorStore.getState().reset();
  vi.restoreAllMocks();
});

describe("SaveErrorToast says where unsaved changes are", () => {
  it("promises no safety it does not have and names the two ways it saves", () => {
    render(<SaveErrorToast message="offline" isAuthenticated />);
    const text = screen.getByRole("status").textContent ?? "";
    expect(text).toContain("Your changes are held in this tab until they save: press Retry, or your next change will try again.");
    expect(text).not.toMatch(/safe|we'll try again/u);
  });
});

// A save the API refuses because it would change a note this browser is not
// shown (409 NOTE_HELD, packages/api routes/public-configs.ts in #389). The
// toast said "press Retry", and retrying sends the same save to the same
// refusal. It shows the API's own words instead, as they come.
describe("SaveErrorToast for a save refused over a note this browser is not shown", () => {
  const REFUSAL = "A note on this plan cannot be changed from here, and this save tried to change it. Clear the note you wrote on that piece.";
  const ROUND = getCatalogueItemBySlug("round-table-6ft-white")?.id ?? "missing-round";

  function table(id: string, label: string, notes = ""): EditorObject {
    return {
      id, assetDefinitionId: ROUND, label, notes, positionX: 0, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0,
      scale: 1, sortOrder: 0, clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null,
    };
  }

  /** A guest plan read without its notes, each table holding one; `tables` carry whatever the person wrote on them here. */
  function refuseSaveOf(tables: readonly EditorObject[]): void {
    useEditorStore.setState({
      configId: "plan-with-held-notes", isPublicPreview: true, notesIncluded: false,
      baseObjects: tables.map((piece) => ({ ...piece, notes: "", noteHeld: true })),
      objects: tables,
      isDirty: true, saveError: REFUSAL, saveErrorCode: "NOTE_HELD",
    });
  }

  it("shows the API's words as they came and offers no Retry, which could not succeed", () => {
    refuseSaveOf([table("t3", "Table 3"), table("t4", "Table 4")]);
    render(<SaveErrorToast message={REFUSAL} isAuthenticated={false} />);
    const text = screen.getByRole("status").textContent ?? "";
    expect(text).toContain(REFUSAL);
    expect(text).not.toMatch(/press Retry|will try again|Couldn't save/u);
    expect(screen.queryByRole("button", { name: /Retry/u })).toBeNull();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeTruthy();
  });

  it("names the piece when the person's words stand over a held note on one piece", () => {
    refuseSaveOf([table("t3", "Table 3", "TEST ONLY typed over"), table("t4", "Table 4")]);
    render(<SaveErrorToast message={REFUSAL} isAuthenticated={false} />);
    expect(screen.getByRole("status").textContent).toContain(`Table 3: ${REFUSAL}`);
  });

  it("names no piece when it cannot tell which: their words stand over held notes on two", () => {
    refuseSaveOf([table("t3", "Table 3", "TEST ONLY typed over"), table("t4", "Table 4", "TEST ONLY and here")]);
    render(<SaveErrorToast message={REFUSAL} isAuthenticated={false} />);
    const text = screen.getByRole("status").textContent ?? "";
    expect(text).toContain(REFUSAL);
    expect(text).not.toContain(`: ${REFUSAL}`);
  });

  it("shows the API's words the same way, with no Retry, for a save refused because it leaves out a piece holding such a note", () => {
    const omitted = "Nothing was saved: this save would remove a piece with a note that cannot be shown here. Reload the page to put it back.";
    refuseSaveOf([table("t3", "Table 3", "TEST ONLY typed over"), table("t4", "Table 4")]);
    useEditorStore.setState({ saveError: omitted, saveErrorCode: "HELD_PIECE_OMITTED" });
    render(<SaveErrorToast message={omitted} isAuthenticated={false} />);
    const text = screen.getByRole("status").textContent ?? "";
    expect(text).toContain(omitted);
    expect(text).not.toMatch(/press Retry|will try again|Couldn't save/u);
    // This refusal is not about words the person wrote, so no piece is named before it.
    expect(text).not.toContain("Table 3");
    expect(screen.queryByRole("button", { name: /Retry/u })).toBeNull();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeTruthy();
  });

  it("says what it always said for any other failed save", () => {
    useEditorStore.setState({ configId: "plan", isDirty: true, saveError: "Network error", saveErrorCode: "NETWORK_ERROR" });
    render(<SaveErrorToast message="Network error" isAuthenticated={false} />);
    expect(screen.getByRole("status").textContent).toContain("Couldn't save — Network error. Your changes are held in this tab until they save: press Retry, or your next change will try again.");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
  });

  // Delta review of #388, D3. Dismiss cleared the refusal from the store, so
  // the header went back to "Save layout" and the slate to "Saving", with
  // nothing in flight and the same save still sure to be refused.
  it("is put away by Dismiss without the refusal being forgotten, so every other surface goes on saying it", () => {
    refuseSaveOf([table("t3", "Table 3", "TEST ONLY typed over"), table("t4", "Table 4")]);
    render(<SaveErrorToast message={REFUSAL} isAuthenticated={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(useEditorStore.getState()).toMatchObject({ saveError: REFUSAL, saveErrorCode: "NOTE_HELD", isDirty: true });
  });

  it("is still cleared by Dismiss for any other failed save", () => {
    useEditorStore.setState({ configId: "plan", isDirty: true, saveError: "Network error", saveErrorCode: "NETWORK_ERROR" });
    render(<SaveErrorToast message="Network error" isAuthenticated={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(useEditorStore.getState()).toMatchObject({ saveError: null, saveErrorCode: null });
  });
});

// A layout that has gone to the venue is locked there: a planner's save is
// refused (409 CONFIG_LOCKED, packages/api middleware/require-editable-config)
// while it is submitted, under review, approved or archived. The notice said
// the server's words and offered Retry, which met the same refusal.
describe("SaveErrorToast for a layout that has gone to the venue", () => {
  const LOCKED = "Configuration is locked and cannot be edited while in review.";

  it.each(["submitted", "under_review", "approved", "archived"] as const)("says so in words that are true while it is %s, where the changes are, and what to do; no Retry", (reviewStatus) => {
    useEditorStore.setState({ configId: "plan", isDirty: true, reviewStatus, reviewLockRefused: true, saveError: LOCKED, saveErrorCode: "CONFIG_LOCKED" });
    // Told apart from the change itself, whose own copy is asked for as it is made.
    useEditorStore.setState({ keptOnDevice: true });
    render(<SaveErrorToast message={LOCKED} isAuthenticated />);
    expect(screen.getByRole("status").textContent).toContain(
      "This layout has gone to the venue and is locked, so the changes on this screen are not saved. Your changes are kept on this device. To change the layout, ask the venue.",
    );
    expect(screen.getByRole("status").textContent).not.toMatch(/Configuration|Retry|will try again|review/u);
    expect(screen.queryByRole("button", { name: /Retry/u })).toBeNull();
    expect(screen.getByRole("button", { name: "Dismiss" })).toBeTruthy();
  });

  it("promises no copy on this device that is not there", () => {
    useEditorStore.setState({ configId: "plan", isDirty: true, saveError: LOCKED, saveErrorCode: "CONFIG_LOCKED", keptOnDevice: false });
    render(<SaveErrorToast message={LOCKED} isAuthenticated />);
    expect(screen.getByRole("status").textContent).not.toContain("kept on this device");
    expect(screen.getByRole("status").textContent).toContain("so the changes on this screen are not saved.");
  });
});

describe("SaveErrorToast timeline isolation", () => {
  it("keeps the save warning intact and disables retry during preview", () => {
    const clearSaveError = vi.fn();
    const saveToServer = vi.fn(() => Promise.resolve(true));
    useEditorStore.setState({ clearSaveError, saveToServer });
    useLayoutTimelinePreviewStore.getState().showScheduleGap("No room phase is scheduled now.");

    render(<SaveErrorToast message="offline" isAuthenticated />);
    const retry = screen.getByRole("button", { name: "Exit preview to retry" });
    expect(retry.hasAttribute("disabled")).toBe(true);
    fireEvent.click(retry);
    expect(clearSaveError).not.toHaveBeenCalled();
    expect(saveToServer).not.toHaveBeenCalled();
    expect(screen.getByText(/Couldn't save/u)).toBeTruthy();

    act(() => { useLayoutTimelinePreviewStore.getState().clear(); });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(clearSaveError).toHaveBeenCalledTimes(1);
    expect(saveToServer).toHaveBeenCalledTimes(1);
  });
});
