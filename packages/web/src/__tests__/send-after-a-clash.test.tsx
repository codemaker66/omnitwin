import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.js";
import * as configApi from "../api/configurations.js";
import type { Configuration, PlacedObject } from "../api/configurations.js";
import { SaveSendPanel } from "../components/editor/SaveSendPanel.js";
import { SaveErrorToast } from "../pages/EditorPage.js";
import { placedObjectToEditor, useEditorStore } from "../stores/editor-store.js";

// ---------------------------------------------------------------------------
// Send, stopped by a save clash, says to use the save notice first. A guest
// whose work is kept on this device does what it says: the notice's own choice
// settles the clash, and the next press of Send goes.
//
// The sentence used to say to reload the page. That settles nothing: a reload
// restores the work kept on the device and raises the same clash again, and
// where the work is not kept it is lost without a word.
//
// The real notice, the real Send panel, the real store and its save; only the
// network, the room and the form after Send are replaced.
// ---------------------------------------------------------------------------

vi.mock("../App.js", () => ({ App: () => null }));
vi.mock("../components/editor/cockpit/PlannerCockpit.js", () => ({ PlannerCockpit: () => null }));
vi.mock("../pages/BlueprintPage.js", () => ({ BlueprintPage: () => null }));
vi.mock("../components/editor/MobilePlannerTopBar.js", () => ({ MobilePlannerTopBar: () => null }));
vi.mock("../components/editor/SubmitForReviewPanel.js", () => ({ SubmitForReviewPanel: () => null }));
vi.mock("../components/editor/ObjectNotePanel.js", () => ({ ObjectNotePanel: () => null }));
vi.mock("../components/editor/EventDetailsPanel.js", () => ({ EventDetailsPanel: () => null }));
vi.mock("../components/editor/GuestEnquiryModal.js", () => ({ GuestEnquiryModal: () => <div data-testid="enquiry-ready" /> }));
vi.mock("../hooks/use-media-query.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../hooks/use-media-query.js")>(),
  useIsNarrowViewport: () => false,
  useIsCoarsePointer: () => false,
}));
vi.mock("../api/spaces.js", () => ({ getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))) }));
vi.mock("../api/action-log.js", () => ({ postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })) }));
vi.mock("../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../api/configurations.js")>(),
  getPublicConfig: vi.fn(),
  publicBatchSave: vi.fn(),
}));

const PLAN = "00000000-0000-4000-8000-00000000c0f2";
const SPACE = "00000000-0000-4000-8000-000000000052";
const VENUE = "00000000-0000-4000-8000-0000000000a2";
const TABLE = "00000000-0000-4000-8000-000000000011";
const SAID = "Not sent: this layout was changed in another tab. Use the save notice first, then send again.";

function wire(positionX: number): PlacedObject {
  return {
    id: TABLE, configurationId: PLAN, assetDefinitionId: "9a6c1f3e-0000-4000-8000-0000000000aa",
    positionX: String(positionX), positionY: "0", positionZ: "1",
    rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0,
    metadata: { displayLabel: "Table 1" },
  };
}

function onServer(revision: number, positionX: number): Configuration {
  return { id: PLAN, spaceId: SPACE, venueId: VENUE, userId: null, name: "TEST ONLY plan", isPublicPreview: true, notesIncluded: true, revision, objects: [wire(positionX)] };
}

/** The page's save notice as the planner mounts it, and the desk's Send beside it. */
function NoticeAndSend(): ReactElement {
  const saveError = useEditorStore((state) => state.saveError);
  const conflict = useEditorStore((state) => state.saveConflict);
  return <>
    {saveError !== null ? <SaveErrorToast message={saveError} isAuthenticated={false} conflict={conflict} /> : null}
    <SaveSendPanel embedded />
  </>;
}

const send = (): HTMLElement => screen.getByRole("button", { name: "Send to Events Team" });
/** A press, through to the end of everything it starts. */
async function press(button: HTMLElement): Promise<void> {
  await act(async () => { fireEvent.click(button); await new Promise((settled) => { setTimeout(settled, 0); }); });
  await act(async () => { await new Promise((settled) => { setTimeout(settled, 0); }); });
}

beforeEach(async () => {
  vi.clearAllMocks();
  window.localStorage.clear();
  useEditorStore.getState().reset();
  // The guest opens revision 2 and moves Table 1. Meanwhile their other tab has saved revision 3.
  vi.mocked(configApi.getPublicConfig).mockResolvedValue(onServer(2, 1));
  await act(async () => { await useEditorStore.getState().loadConfiguration(PLAN, false); });
  act(() => { useEditorStore.setState({ objects: [placedObjectToEditor(wire(7))], isDirty: true }); });
  vi.mocked(configApi.getPublicConfig).mockResolvedValue(onServer(3, 4));
  vi.mocked(configApi.publicBatchSave).mockRejectedValue(new ApiError(409, "Layout changed on the server. Reload before saving again.", "REVISION_CONFLICT", {
    expectedRevision: 2, currentRevision: 3, changedBy: null, changedAt: "2026-12-19T19:00:00.000Z",
  }));
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().reset();
  window.localStorage.clear();
});

describe("Send after a save clash, for a guest whose work is kept on this device", () => {
  it("says to use the save notice first; the notice's own choice settles the clash, and the next press goes", async () => {
    render(<NoticeAndSend />);
    expect(useEditorStore.getState().keptOnDevice).toBe(true);

    await press(send());

    expect(useEditorStore.getState().saveConflict).not.toBeNull();
    expect(screen.getByRole("alert").textContent).toBe(SAID);
    expect(screen.queryByTestId("enquiry-ready")).toBeNull();
    // The save notice is there, with its own choice.
    const reload = screen.getByRole("button", { name: "Reload" });

    await press(reload);

    const settled = useEditorStore.getState();
    expect(settled.saveConflict).toBeNull();
    expect(settled.configRevision).toBe(3);
    expect(settled.objects.map((piece) => piece.positionX)).toEqual([4]);
    expect(screen.getByRole("alert").textContent).toBe("");
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();

    await press(send());

    expect(screen.getByTestId("enquiry-ready")).toBeTruthy();
    expect(configApi.publicBatchSave).toHaveBeenCalledTimes(1);
  });

  it("stops pointing to the save notice once it is put away, and advises nothing that cannot be done", async () => {
    render(<NoticeAndSend />);
    await press(send());
    expect(screen.getByRole("alert").textContent).toBe(SAID);

    await press(screen.getByRole("button", { name: "Dismiss" }));

    expect(useEditorStore.getState().saveConflict).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Reload" })).toBeNull();
    expect(screen.getByRole("alert").textContent).toBe("Not sent: this layout was changed in another tab, and cannot be sent until that is settled.");
  });
});
