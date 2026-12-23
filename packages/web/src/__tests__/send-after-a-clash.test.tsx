import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.js";
import * as configApi from "../api/configurations.js";
import type { Configuration, PlacedObject } from "../api/configurations.js";
import { SaveClashNotice } from "../components/editor/SaveClashNotice.js";
import { SaveSendPanel } from "../components/editor/SaveSendPanel.js";
import { placedObjectToEditor, useEditorStore } from "../stores/editor-store.js";

// ---------------------------------------------------------------------------
// Send, stopped by a save clash, says to choose which version to keep. A guest
// whose work is kept on this device does what it says: the planner's notice
// asks, the guest keeps theirs, and the next press of Send goes.
//
// It never says to reload the page. That settles nothing: a reload restores
// the work kept on the device and raises the same clash again, and where the
// work is not kept it is lost without a word.
//
// The real notice, the real Send panel, the real store and its save; only the
// network and the form after Send are replaced.
// ---------------------------------------------------------------------------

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
const SAID = "Not sent: this layout was changed in another tab. Choose which version to keep, then send again.";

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

/** The planner's notice of a clash and the desk's Send beside it, as today's planner mounts them. */
function NoticeAndSend(): ReactElement {
  return <><SaveClashNotice /><SaveSendPanel embedded /></>;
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
  vi.mocked(configApi.publicBatchSave).mockRejectedValueOnce(new ApiError(409, "Layout changed on the server. Reload before saving again.", "REVISION_CONFLICT", {
    expectedRevision: 2, currentRevision: 3, changedBy: null, changedAt: "2026-12-19T19:00:00.000Z",
  }));
  vi.mocked(configApi.publicBatchSave).mockResolvedValue({ objects: [wire(7)], revision: 4 });
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().reset();
  window.localStorage.clear();
});

describe("Send after a save clash, for a guest whose work is kept on this device", () => {
  it("says to choose which version to keep; Keep mine saves the guest's own over the newer one, and the next press goes", async () => {
    render(<NoticeAndSend />);
    expect(useEditorStore.getState().keptOnDevice).toBe(true);

    await press(send());

    expect(useEditorStore.getState().saveConflict).not.toBeNull();
    expect(screen.getByRole("alert").textContent).toBe(SAID);
    expect(screen.queryByTestId("enquiry-ready")).toBeNull();

    await press(screen.getByRole("button", { name: "Keep mine" }));

    const settled = useEditorStore.getState();
    expect(settled.saveConflict).toBeNull();
    expect(settled.configRevision).toBe(4);
    expect(settled.objects.map((piece) => piece.positionX)).toEqual([7]);
    expect(screen.getByRole("alert").textContent).toBe("");
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();

    await press(send());

    expect(screen.getByTestId("enquiry-ready")).toBeTruthy();
    expect(configApi.publicBatchSave).toHaveBeenCalledTimes(2);
  });

  it("brings the choice back when it was put away, since the sentence points to it", async () => {
    render(<NoticeAndSend />);
    await press(send());
    await press(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("button", { name: "Keep mine" })).toBeNull();
    expect(useEditorStore.getState().saveConflict).not.toBeNull();

    await press(send());

    expect(screen.getByRole("alert").textContent).toBe(SAID);
    expect(screen.getByRole("button", { name: "Keep mine" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show the newer version" })).toBeTruthy();
  });
});
