import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.js";
import type { Configuration } from "../api/configurations.js";
import type { Space, Venue } from "../api/spaces.js";

// ---------------------------------------------------------------------------
// A save clash, with the planner's real bridge.
//
// Someone else's change reaches the server first, and the save of this
// person's is refused. The planner then asks which version goes on. This file
// follows both answers through the real page, the real notice, the real editor
// store, the real room store and the bridge between them, with the person's
// change made in the room, as a drag makes it. Only the network, the drawn
// room and the planner's heavy panels are replaced. A spy stands where the
// live room's client registers, to hear anything the page would tell other
// people in the layout.
//
// Until this the planner offered Reload alone. It threw this person's work
// away, put the loading screen up, and with the connection gone left them on a
// screen that said the plan would not load again (T-837).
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

async function plannerOpenOn(configId: string): Promise<void> {
  await waitFor(() => {
    expect(screen.getByTestId("planner-3d-shell").getAttribute("data-planner-config-id")).toBe(configId);
  });
}

/** Moves the test's clock on, and lets what is then due settle. */
async function tick(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

function setBrowserOnline(online: boolean): void {
  Object.defineProperty(window.navigator, "onLine", { configurable: true, get: () => online });
  act(() => { window.dispatchEvent(new Event(online ? "online" : "offline")); });
}

/** What the live room's client would be told, from the moment it is listening. */
function listenAsTheLiveRoom(): { readonly onLocalChange: ReturnType<typeof vi.fn>; readonly onSaved: ReturnType<typeof vi.fn> } {
  const heard = { onLocalChange: vi.fn(), onSaved: vi.fn() };
  setEditorLiveHooks(heard);
  return heard;
}

/** Their version, revision 4: the same table, moved to 5 m along. */
const THEIRS = plan("plan-open", { revision: 4, objects: [{ ...TABLE, id: "plan-open-table", configurationId: "plan-open", positionX: "5" }] });

const tableInTheRoom = (): number | undefined => usePlacementStore.getState().placedItems.find((item) => item.id === "plan-open-table")?.x;

/** Where the table stood, and where this person then put it, as the room measures it. */
let before = 0;
let mine = 0;

/**
 * A guest's plan open in the planner; its table moved in the room, as a drag moves it; the save the bridge sends
 * for that refused, because someone else's change got to the server first. The planner now asks which version goes on.
 */
async function moveTheTableThenMeetAClash(theirsCanBeRead = true): Promise<void> {
  configApi.getPublicConfig.mockResolvedValue(plan("plan-open"));
  render(<RouterProvider router={createMemoryRouter(routes, { initialEntries: ["/plan/plan-open"] })} />);
  await plannerOpenOn("plan-open");
  // The bridge has put the plan's table in the room.
  await waitFor(() => { expect(usePlacementStore.getState().placedItems.map((item) => item.id)).toEqual(["plan-open-table"]); });
  expect(useEditorStore.getState().isDirty).toBe(false);
  before = tableInTheRoom() ?? Number.NaN;
  mine = before + 2;
  conflictApi.parseRevisionConflict.mockImplementation((error) => (error === CLASH
    ? { expectedRevision: 3, currentRevision: 4, message: CLASH.message, changedBy: null, changedAt: null }
    : null));
  configApi.publicBatchSave.mockRejectedValueOnce(CLASH);
  if (theirsCanBeRead) configApi.getPublicConfig.mockResolvedValue(THEIRS);
  else configApi.getPublicConfig.mockRejectedValue(NO_CONNECTION);

  act(() => {
    usePlacementStore.setState({ placedItems: usePlacementStore.getState().placedItems.map((item) => ({ ...item, x: mine })) });
  });
  expect(useEditorStore.getState().isDirty).toBe(true);
  await tick(SAVE_PAUSE_MS + 200);

  await waitFor(() => { expect(useEditorStore.getState().saveConflict).not.toBeNull(); });
  expect(configApi.publicBatchSave).toHaveBeenCalledTimes(1);
  expect(useEditorStore.getState()).toMatchObject({ isDirty: true, keptOnDevice: true });
}

const notice = (): HTMLElement => screen.getByRole("region", { name: "This layout was changed elsewhere." });
const choose = async (name: string): Promise<void> => {
  await act(async () => { fireEvent.click(within(notice()).getByRole("button", { name })); await Promise.resolve(); });
};
/** The version the server holds after the next save lands, which says what it was sent. */
function theNextSaveLands(): void {
  configApi.publicBatchSave.mockImplementationOnce((_id, objects, revision) => Promise.resolve({
    revision: revision + 1,
    objects: objects.map((piece, index) => ({ ...TABLE, id: piece.id ?? `placed-${String(index)}`, configurationId: "plan-open",
      positionX: String(piece.positionX), positionY: String(piece.positionY), positionZ: String(piece.positionZ) })),
  }));
}
/** The revision each save was made over. */
const savedOver = (): readonly unknown[] => configApi.publicBatchSave.mock.calls.map((call) => call[2]);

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
  setBrowserOnline(true);
  cleanup();
  setEditorLiveHooks(null);
  vi.clearAllTimers();
  vi.useRealTimers();
  usePlacementStore.setState({ placedItems: [] });
  useEditorStore.getState().reset();
  useEditorStore.setState({ isOnline: true });
});

describe("a save clash, with the planner's real bridge", () => {
  it("says what they changed, and offers both versions", async () => {
    await moveTheTableThenMeetAClash();
    expect(notice().textContent).toContain("The newer version moved");
    expect(within(notice()).getAllByRole("button").map((button) => button.textContent)).toEqual(["Show the newer version", "Keep mine", "Not now"]);
  });

  it("puts the newer version in the room without leaving the planner, sends nothing, and tells the live room nothing", async () => {
    await moveTheTableThenMeetAClash();
    const liveRoom = listenAsTheLiveRoom();
    const planner = screen.getByTestId("planner-cockpit");

    await choose("Show the newer version");

    await waitFor(() => { expect(useEditorStore.getState().configRevision).toBe(4); });
    expect(screen.queryByRole("region", { name: /changed/u })).toBeNull();
    // Their table is where they put it, in the same planner: it never gave way to a loading screen.
    expect(tableInTheRoom()).toBeCloseTo(before * 5, 5);
    expect(screen.getByTestId("planner-cockpit")).toBe(planner);
    // Past the bridge's save pause, so a save it had left waiting would have gone by now.
    await tick(SAVE_PAUSE_MS + 1000);
    expect(configApi.publicBatchSave).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().isDirty).toBe(false);
    expect(liveRoom.onLocalChange).not.toHaveBeenCalled();
  });

  it("brings this person's version back with Undo, in the room too, and asks again: nothing is saved over the newer one until they choose", async () => {
    await moveTheTableThenMeetAClash();
    await choose("Show the newer version");
    await waitFor(() => { expect(useEditorStore.getState().configRevision).toBe(4); });
    const liveRoom = listenAsTheLiveRoom();

    act(() => { useEditorStore.getState().undo(); });

    expect(tableInTheRoom()).toBeCloseTo(mine, 5);
    // Past the bridge's save pause.
    await tick(SAVE_PAUSE_MS + 1000);
    expect(savedOver()).toEqual([3]);
    expect(liveRoom.onLocalChange).not.toHaveBeenCalled();
    expect(useEditorStore.getState()).toMatchObject({ isDirty: true, keptOnDevice: true });

    theNextSaveLands();
    await choose("Keep mine");
    await waitFor(() => { expect(useEditorStore.getState().isDirty).toBe(false); });
    expect(savedOver()).toEqual([3, 4]);
    expect(tableInTheRoom()).toBeCloseTo(mine, 5);
  });

  it("leaves the plan open, with this person's work, when the newer version was never read and still cannot be, and says so", async () => {
    await moveTheTableThenMeetAClash(false);

    await choose("Show the newer version");

    expect(within(notice()).getByRole("alert").textContent).toBe("The newer version could not be read, so yours is still open. Try again.");
    expect(screen.queryByRole("heading", { name: /would not/u })).toBeNull();
    expect(tableInTheRoom()).toBeCloseTo(mine, 5);
    expect(useEditorStore.getState()).toMatchObject({ configId: "plan-open", isDirty: true, keptOnDevice: true });
    expect(configApi.publicBatchSave).toHaveBeenCalledTimes(1);
  });

  it("saves this person's version over the newer one with Keep mine, and goes on saving afterwards", async () => {
    await moveTheTableThenMeetAClash();
    theNextSaveLands();

    await choose("Keep mine");

    await waitFor(() => { expect(useEditorStore.getState().isDirty).toBe(false); });
    expect(screen.queryByRole("region", { name: /changed/u })).toBeNull();
    expect(tableInTheRoom()).toBeCloseTo(mine, 5);
    theNextSaveLands();
    act(() => {
      usePlacementStore.setState({ placedItems: usePlacementStore.getState().placedItems.map((item) => ({ ...item, x: item.x + 1 })) });
    });
    await tick(SAVE_PAUSE_MS + 200);
    await waitFor(() => { expect(configApi.publicBatchSave).toHaveBeenCalledTimes(3); });
    expect(savedOver()).toEqual([3, 4, 5]);
  });

  it("goes on asking when Keep mine cannot reach the server for want of a connection", async () => {
    await moveTheTableThenMeetAClash();
    setBrowserOnline(false);
    configApi.publicBatchSave.mockRejectedValueOnce(NO_CONNECTION);

    await choose("Keep mine");

    // Offline is not a failure, so no error is left standing. The choice is.
    await waitFor(() => { expect(configApi.publicBatchSave).toHaveBeenCalledTimes(2); });
    await waitFor(() => { expect(useEditorStore.getState()).toMatchObject({ isSaving: false, saveError: null }); });
    expect(within(notice()).getByRole("button", { name: "Keep mine" })).toBeTruthy();
    expect(tableInTheRoom()).toBeCloseTo(mine, 5);
  });

  it("saves nothing while the choice is put away, and keeps the work on this device", async () => {
    await moveTheTableThenMeetAClash();
    fireEvent.click(within(notice()).getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("region", { name: /changed/u })).toBeNull();
    // No other save notice takes its place: there is nothing to retry.
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();

    act(() => {
      usePlacementStore.setState({ placedItems: usePlacementStore.getState().placedItems.map((item) => ({ ...item, x: item.x + 1 })) });
    });
    await tick(SAVE_PAUSE_MS + 1000);

    expect(configApi.publicBatchSave).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState()).toMatchObject({ isDirty: true, keptOnDevice: true });
  });
});
