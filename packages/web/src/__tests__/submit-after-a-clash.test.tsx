import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.js";
import * as reviewApi from "../api/configuration-reviews.js";
import * as configApi from "../api/configurations.js";
import type { Configuration, PlacedObject } from "../api/configurations.js";
import { SaveClashNotice } from "../components/editor/SaveClashNotice.js";
import { SubmitForReviewPanel } from "../components/editor/SubmitForReviewPanel.js";
import { resetGangwayReviewRecordForTesting } from "../lib/gangway-review-record.js";
import { SAVE_CLASH_ID } from "../lib/save-clash.js";
import { useAuthStore } from "../stores/auth-store.js";
import { placedObjectToEditor, useEditorStore } from "../stores/editor-store.js";
import { useRoomDimensionsStore } from "../stores/room-dimensions-store.js";

// ---------------------------------------------------------------------------
// A layout sent for approval, stopped because a newer version of it was saved
// elsewhere. The panel says to choose which version to keep, so the choice has
// to be there: put away, the press it stopped brings it back, with the
// keyboard on it. Once the person has chosen, the sentence goes, and the next
// press sends what they chose.
//
// The real panel, the real notice, the real store and its save; only the
// network is replaced.
// ---------------------------------------------------------------------------

vi.mock("../api/spaces.js", () => ({ getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))) }));
vi.mock("../api/action-log.js", () => ({ postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })) }));
vi.mock("../observability/failure-reports.js", () => ({ reportFailure: vi.fn() }));
vi.mock("../api/configurations.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../api/configurations.js")>(),
  getConfig: vi.fn(),
  authBatchSave: vi.fn(),
  patchConfigMetadata: vi.fn(),
}));
vi.mock("../api/configuration-reviews.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../api/configuration-reviews.js")>(),
  getAvailableTransitions: vi.fn(),
  getReviewHistory: vi.fn(),
  submitForReview: vi.fn(),
}));

const PLAN = "00000000-0000-4000-8000-00000000c0f3";
const SPACE = "00000000-0000-4000-8000-000000000053";
const VENUE = "00000000-0000-4000-8000-0000000000a3";
const TABLE = "00000000-0000-4000-8000-000000000012";
const SAID = "The layout has not gone to the venue: it was changed elsewhere. Choose which version to keep, then send it again.";

/** What the review route answers a layout it takes. */
const SENT: Awaited<ReturnType<typeof reviewApi.submitForReview>> = {
  created: true, reviewStatus: "submitted", notificationPolicy: "team_requested",
  snapshot: { id: "00000000-0000-4000-8000-0000000000e1", configurationId: PLAN, version: 1, diagramUrl: null, pdfUrl: null, sourceHash: "0".repeat(64), createdAt: "2026-12-22T19:05:00.000Z", createdBy: null, approvedAt: null, approvedBy: null },
};

function wire(positionX: number): PlacedObject {
  return {
    id: TABLE, configurationId: PLAN, assetDefinitionId: "9a6c1f3e-0000-4000-8000-0000000000aa",
    positionX: String(positionX), positionY: "0", positionZ: "1",
    rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0,
    metadata: { displayLabel: "Table 1" },
  };
}

/** The layout as the server holds it: its number and where Table 1 stands. */
let onServer = { revision: 2, at: 1 };

function layout(): Configuration {
  return { id: PLAN, spaceId: SPACE, venueId: VENUE, userId: "user-1", name: "TEST ONLY plan", isPublicPreview: false, revision: onServer.revision, objects: [wire(onServer.at)], metadata: null };
}

/** The panel and the planner's notice of a clash beside it, as today's planner mounts them. */
function PanelAndNotice(): ReactElement {
  return <><SaveClashNotice /><SubmitForReviewPanel /></>;
}

const submit = (): Promise<HTMLElement> => screen.findByRole("button", { name: "Submit for Approval" });
const notice = (): HTMLElement | null => document.getElementById(SAVE_CLASH_ID);
const alerts = (): readonly (string | null)[] => screen.queryAllByRole("alert").map((line) => line.textContent);

/** A press of Submit, through to the end of the send it starts: once sent, the button has gone. */
async function press(button: HTMLElement): Promise<void> {
  act(() => { button.focus(); fireEvent.click(button); });
  await waitFor(() => { expect(button.isConnected && button.getAttribute("aria-busy") === "true").toBe(false); });
}

beforeEach(async () => {
  vi.clearAllMocks();
  window.localStorage.clear();
  resetGangwayReviewRecordForTesting();
  useEditorStore.getState().reset();
  useAuthStore.setState({ isAuthenticated: true, isLoading: false });
  onServer = { revision: 2, at: 1 };
  vi.mocked(configApi.getConfig).mockImplementation(() => Promise.resolve(layout()));
  vi.mocked(configApi.patchConfigMetadata).mockResolvedValue({});
  vi.mocked(configApi.authBatchSave).mockImplementation((_id, batch, expectedRevision) => {
    if (expectedRevision !== onServer.revision) {
      return Promise.reject(new ApiError(409, "Layout changed on the server. Reload before saving again.", "REVISION_CONFLICT", {
        expectedRevision, currentRevision: onServer.revision, changedBy: null, changedAt: "2026-12-22T19:00:00.000Z",
      }));
    }
    onServer = { revision: onServer.revision + 1, at: batch[0]?.positionX ?? 0 };
    return Promise.resolve({ objects: [wire(onServer.at)], revision: onServer.revision });
  });
  vi.mocked(reviewApi.getAvailableTransitions).mockResolvedValue({ currentStatus: "draft", availableTransitions: ["submitted"], internalDemoReviewEligible: false });
  vi.mocked(reviewApi.getReviewHistory).mockResolvedValue([]);
  vi.mocked(reviewApi.submitForReview).mockResolvedValue(SENT);
  // The person opens revision 2 and moves Table 1; meanwhile a colleague has saved revision 3.
  await act(async () => { await useEditorStore.getState().loadConfiguration(PLAN, true); });
  useRoomDimensionsStore.getState().setRoomId(SPACE);
  act(() => { useEditorStore.setState({ objects: [placedObjectToEditor(wire(7))], isDirty: true }); });
  onServer = { revision: 3, at: 4 };
});

afterEach(() => {
  cleanup();
  resetGangwayReviewRecordForTesting();
  useEditorStore.getState().reset();
  useAuthStore.setState({ isAuthenticated: false });
  window.localStorage.clear();
});

describe("Submit for Approval, stopped by a newer version saved elsewhere", () => {
  it("says to choose, with the keyboard on the choice, and a put-away choice comes back for the next press", async () => {
    render(<PanelAndNotice />);
    await press(await submit());
    expect(alerts()).toContain(SAID);
    await waitFor(() => { expect(document.activeElement).toBe(notice()); });

    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(notice()).toBeNull();
    // Put away, the choice is still to be made: the sentence stands.
    expect(alerts()).toContain(SAID);

    await press(await submit());
    expect(alerts()).toContain(SAID);
    await waitFor(() => { expect(document.activeElement).toBe(notice()); });
    expect(screen.getByRole("button", { name: "Keep mine" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Show the newer version" })).toBeTruthy();
    expect(reviewApi.submitForReview).not.toHaveBeenCalled();
  });

  it.each([
    ["Keep mine", 7],
    ["Show the newer version", 4],
  ] as const)("lets the sentence go once %s is pressed, and the next press sends that version", async (choice, at) => {
    render(<PanelAndNotice />);
    await press(await submit());
    fireEvent.click(await screen.findByRole("button", { name: choice }));
    await waitFor(() => { expect(useEditorStore.getState().saveConflict).toBeNull(); });
    await waitFor(() => { expect(alerts()).not.toContain(SAID); });

    const held: number[] = [];
    vi.mocked(reviewApi.submitForReview).mockImplementation(() => {
      held.push(onServer.at);
      return Promise.resolve(SENT);
    });
    await press(await submit());
    await waitFor(() => { expect(held).toEqual([at]); });
    expect(useEditorStore.getState().objects.map((piece) => piece.positionX)).toEqual([at]);
  });
});
