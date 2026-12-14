import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.js";
import type { Configuration } from "../api/configurations.js";
import type { Space, Venue } from "../api/spaces.js";

// ---------------------------------------------------------------------------
// A plan that would not load again, with the planner's real bridge (T-837).
//
// EditorPage.load-failure.test.tsx stands in for the bridge between the 3D
// room and the editor store. One journey needs the real one: a save clash,
// then Reload with the connection gone. Reload lets the unsaved work go. The
// planner then comes off the screen for the read, and the bridge, as it goes,
// sends whatever is still unsaved. Before the fix that was the very work the
// person had just let go, sent to the plan once more; "Start a new plan" then
// sent it again and said it had been kept on this device.
//
// So this file mounts the real bridge, the real room store and the real editor
// store, and the person's change is made in the room, as a drag makes it. Only
// the network, the drawn room and the planner's heavy panels are replaced. A
// spy stands where the live room's client registers, to hear anything the
// page would tell other people in the layout.
// ---------------------------------------------------------------------------

vi.mock("../components/planner-chrome/PlannerChromeV2.js", () => ({ PlannerChromeV2: () => <div data-testid="planner-chrome-v2" /> }));
vi.mock("../components/editor/cockpit/PlannerCockpit.js", () => ({
  PlannerCockpit: () => <div data-testid="planner-cockpit" />,
}));
vi.mock("../pages/BlueprintPage.js", () => ({ BlueprintPage: () => null }));
vi.mock("../components/editor/SaveSendPanel.js", () => ({ SaveSendPanel: () => null }));
vi.mock("../components/editor/MobilePlannerTopBar.js", () => ({ MobilePlannerTopBar: () => null }));
vi.mock("../components/editor/SubmitForReviewPanel.js", () => ({ SubmitForReviewPanel: () => null }));
// The live room's client is not mounted: the spy below takes its place in the store.
vi.mock("../components/editor/LayoutLiveLayer.js", () => ({ LayoutLiveLayer: () => null }));
vi.mock("../components/editor/ObjectNotePanel.js", () => ({ ObjectNotePanel: () => null }));
vi.mock("../components/editor/EventDetailsPanel.js", () => ({ EventDetailsPanel: () => null }));
vi.mock("../components/truth/TruthModeIndicator.js", () => ({ TruthModeIndicator: () => null }));
vi.mock("../hooks/use-media-query.js", () => ({ useIsCoarsePointer: () => false, useIsNarrowViewport: () => false }));
vi.mock("../api/configuration-conflict.js", () => ({ parseRevisionConflict: vi.fn() }));
vi.mock("../api/action-log.js", () => ({
  postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })),
}));
vi.mock("../api/configurations.js", () => ({
  getPublicConfig: vi.fn(),
  getConfig: vi.fn(),
  createPublicConfig: vi.fn(),
  claimConfig: vi.fn(),
  publicBatchSave: vi.fn(),
  authBatchSave: vi.fn(),
  patchConfigMetadata: vi.fn(),
}));
vi.mock("../api/spaces.js", () => ({ listVenues: vi.fn(), listSpaces: vi.fn(), getSpace: vi.fn(), getVenue: vi.fn() }));

const configApi = vi.mocked(await import("../api/configurations.js"));
const spacesApi = vi.mocked(await import("../api/spaces.js"));
const conflictApi = vi.mocked(await import("../api/configuration-conflict.js"));
const actionLog = vi.mocked(await import("../api/action-log.js"));
const { EditorPage } = await import("../pages/EditorPage.js");
const { __resetEditorBridgeMountCountForTests } = await import("../components/editor/EditorBridge.js");
const { useAuthStore } = await import("../stores/auth-store.js");
const { setEditorLiveHooks, useEditorStore } = await import("../stores/editor-store.js");
const { usePlacementStore } = await import("../stores/placement-store.js");
const eventKind = await import("../lib/event-kind-record.js");

const venue: Venue = { id: "venue-trades", name: "Trades Hall", slug: "trades-hall", address: "85 Glassford Street", logoUrl: null, brandColour: null };
const reception: Space = { id: "space-reception", venueId: venue.id, name: "Reception Room", slug: "reception-room", widthM: "12", lengthM: "10", heightM: "4", floorPlanOutline: [] };

const TABLE = { id: "plan-table", configurationId: "plan-1", assetDefinitionId: "round-table-6ft", positionX: "1", positionY: "0",
  positionZ: "2", rotationX: "0", rotationY: "0", rotationZ: "0", scale: "1", sortOrder: 0, metadata: null };

function plan(id: string, extra: Partial<Configuration> = {}): Configuration {
  return { id, spaceId: reception.id, venueId: venue.id, userId: null, name: id, isPublicPreview: true, revision: 3,
    updatedAt: "2026-12-09T10:00:00.000Z", objects: [{ ...TABLE, id: `${id}-table`, configurationId: id }], ...extra };
}

const NO_CONNECTION = new ApiError(0, "Network error — check your connection", "NETWORK_ERROR");
const CLASH = new ApiError(409, "This layout changed in another tab. Reload the server copy before saving again.", "REVISION_CONFLICT");

/** The pause the bridge waits after a change in the room before it saves. */
const SAVE_PAUSE_MS = 3000;

const routes = [
  { path: "/plan", element: <EditorPage /> },
  { path: "/plan/:code", element: <EditorPage /> },
];

type Router = ReturnType<typeof createMemoryRouter>;

function address(router: Router): string {
  return router.state.location.pathname + router.state.location.search;
}

async function plannerOpenOn(configId: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getByTestId("planner-3d-shell").getAttribute("data-planner-config-id")).toBe(configId);
  });
}

/** Moves the test's clock on, and lets what is then due settle. */
async function tick(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

/** Every request made so far that names this plan, by the API call that made it. */
function requestsNaming(configId: string): string[] {
  const made: Record<string, readonly (readonly unknown[])[]> = {
    getPublicConfig: configApi.getPublicConfig.mock.calls,
    getConfig: configApi.getConfig.mock.calls,
    createPublicConfig: configApi.createPublicConfig.mock.calls,
    claimConfig: configApi.claimConfig.mock.calls,
    publicBatchSave: configApi.publicBatchSave.mock.calls,
    authBatchSave: configApi.authBatchSave.mock.calls,
    patchConfigMetadata: configApi.patchConfigMetadata.mock.calls,
  };
  return Object.entries(made).flatMap(([name, calls]) => calls.filter((args) => JSON.stringify(args).includes(configId)).map(() => name));
}

/** What the live room's client would be told, from the moment it is listening. */
function listenAsTheLiveRoom(): { readonly onLocalChange: ReturnType<typeof vi.fn>; readonly onSaved: ReturnType<typeof vi.fn> } {
  const heard = { onLocalChange: vi.fn(), onSaved: vi.fn() };
  setEditorLiveHooks(heard);
  return heard;
}

/**
 * A guest's plan open in the planner; its table moved in the room, as a drag moves it; the save the bridge sends
 * for that refused, because someone else's change got to the server first. The planner now offers Reload.
 */
async function moveTheTableThenMeetAClash(): Promise<Router> {
  configApi.getPublicConfig.mockResolvedValue(plan("plan-open"));
  const router = createMemoryRouter(routes, { initialEntries: ["/plan/plan-open"] });
  render(<RouterProvider router={router} />);
  await plannerOpenOn("plan-open");
  // The bridge has put the plan's table in the room.
  await waitFor(() => { expect(usePlacementStore.getState().placedItems.map((item) => item.id)).toEqual(["plan-open-table"]); });
  expect(useEditorStore.getState().isDirty).toBe(false);
  conflictApi.parseRevisionConflict.mockReturnValue({ expectedRevision: 3, currentRevision: 4, message: CLASH.message, changedBy: null, changedAt: null });
  configApi.publicBatchSave.mockRejectedValue(CLASH);

  act(() => {
    usePlacementStore.setState({ placedItems: usePlacementStore.getState().placedItems.map((item) => ({ ...item, x: item.x + 2 })) });
  });
  expect(useEditorStore.getState().isDirty).toBe(true);
  await tick(SAVE_PAUSE_MS + 200);

  await waitFor(() => { expect(useEditorStore.getState().saveConflict).not.toBeNull(); });
  expect(configApi.publicBatchSave).toHaveBeenCalledTimes(1);
  expect(useEditorStore.getState()).toMatchObject({ isDirty: true, keptOnDevice: true });
  return router;
}

/** Reload, the one thing a clash offers, pressed with the connection gone: the plan will not load again. */
async function pressReloadWithNoConnection(): Promise<void> {
  configApi.getPublicConfig.mockRejectedValue(NO_CONNECTION);
  fireEvent.click(screen.getByRole("button", { name: "Reload" }));
  await screen.findByRole("heading", { name: "This plan would not load again" });
}

beforeEach(() => {
  vi.clearAllMocks();
  // The clock moves by itself, so the page's own waits pass, and the test can also move it past the save pause.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  localStorage.clear();
  __resetEditorBridgeMountCountForTests();
  usePlacementStore.setState({ placedItems: [] });
  useEditorStore.getState().reset();
  useEditorStore.setState({ isOnline: true });
  useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: false, error: null, accessStatus: "signed_out", accessEmail: null });
  configApi.getPublicConfig.mockReset();
  configApi.getConfig.mockReset();
  configApi.publicBatchSave.mockReset();
  conflictApi.parseRevisionConflict.mockReset();
  conflictApi.parseRevisionConflict.mockReturnValue(null);
  spacesApi.listVenues.mockResolvedValue([venue]);
  spacesApi.listSpaces.mockResolvedValue([reception]);
  spacesApi.getVenue.mockResolvedValue({ ...venue, spaces: [reception] });
  spacesApi.getSpace.mockResolvedValue(reception);
  configApi.createPublicConfig.mockResolvedValue(plan("plan-new", { objects: [] }));
  configApi.patchConfigMetadata.mockResolvedValue({ id: "written" });
  eventKind.resetEventKindQuestionForTesting();
});

afterEach(() => {
  cleanup();
  setEditorLiveHooks(null);
  vi.clearAllTimers();
  vi.useRealTimers();
  usePlacementStore.setState({ placedItems: [] });
  useEditorStore.getState().reset();
  useEditorStore.setState({ isOnline: true });
});

describe("a plan that would not load again, with the planner's real bridge (T-837)", () => {
  it("sends the plan nothing more, and tells the live room nothing, once Reload has let the unsaved work go", async () => {
    await moveTheTableThenMeetAClash();
    const liveRoom = listenAsTheLiveRoom();

    await pressReloadWithNoConnection();

    // Past the bridge's save pause, so a save it had left waiting would have gone by now.
    await tick(SAVE_PAUSE_MS + 1000);
    // The one save is the clash's own. The work was let go before the planner came off the screen, so the bridge
    // had nothing to send as it went.
    expect(configApi.publicBatchSave).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState()).toMatchObject({ configId: "plan-open", isDirty: false, keptOnDevice: false });
    // Other people in the layout may hold the newer version by now: they are never sent this person's old pieces.
    expect(liveRoom.onLocalChange).not.toHaveBeenCalled();
  });

  it("then starts a new plan with no request to the old one and no word of kept work", async () => {
    const router = await moveTheTableThenMeetAClash();
    const liveRoom = listenAsTheLiveRoom();
    await pressReloadWithNoConnection();
    const askedOfTheOldPlan = requestsNaming("plan-open");

    fireEvent.click(screen.getByRole("button", { name: "Start a new plan" }));

    await plannerOpenOn("plan-new");
    await tick(SAVE_PAUSE_MS + 1000);
    expect(address(router)).toBe("/plan/plan-new");
    expect(requestsNaming("plan-open")).toEqual(askedOfTheOldPlan);
    expect(actionLog.postActionBatch).not.toHaveBeenCalled();
    expect(useEditorStore.getState().leftBehind).toBeNull();
    expect(screen.queryByText(/kept on this device/u)).toBeNull();
    expect(liveRoom.onLocalChange).not.toHaveBeenCalled();
    // The room holds the new plan's pieces, which are none: the old plan's table did not come with it.
    expect(usePlacementStore.getState().placedItems).toEqual([]);
  });
});
