import { TRADES_HALL_ROOMS, type GangwayReview } from "@omnitwin/types";
import { act, cleanup, render } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../api/client.js";
import * as configApi from "../api/configurations.js";
import type { Configuration, PlacedObject } from "../api/configurations.js";
import * as spacesApi from "../api/spaces.js";
import type { Space } from "../api/spaces.js";
import { EditorBridge, __resetEditorBridgeMountCountForTests, placedItemToEditor } from "../components/editor/EditorBridge.js";
import { GRAND_HALL_RENDER_DIMENSIONS } from "../constants/scale.js";
import { usePlannerRoomDimensions } from "../hooks/use-planner-room-dimensions.js";
import { GANGWAY_RECORD_DELAY_MS, layoutGangwayReview, resetGangwayReviewRecordForTesting } from "../lib/gangway-review-record.js";
import type { PlacedItem } from "../lib/placement.js";
import { cardParamsFor, stampSetup } from "../lib/setup-cards.js";
import { useAuthStore, type AuthUser } from "../stores/auth-store.js";
import { useDoorClearSpaceStore } from "../stores/door-clear-space-store.js";
import { editorToBatch, useEditorStore } from "../stores/editor-store.js";
import { usePlacementStore } from "../stores/placement-store.js";
import { useRoomDimensionsStore } from "../stores/room-dimensions-store.js";

// ---------------------------------------------------------------------------
// A signed-in layout's gangway review goes with its save (T-856), and is worked
// out from the layout's own room. Any change the store saves for now asks for
// it, work restored from this device as a layout opens included, and the room
// is read apart from the layout: a review worked out before that read answers
// is the Grand Hall's size with no doors. It named pinches the room does not
// have, and lost the venue's decision on one it has.
//
// The real bridge, store, room hook and review; only the network is replaced.
// ---------------------------------------------------------------------------

vi.mock("../api/configurations.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/configurations.js")>()),
  getConfig: vi.fn(),
  authBatchSave: vi.fn(),
  patchConfigMetadata: vi.fn(),
}));
vi.mock("../api/spaces.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../api/spaces.js")>()),
  getSpace: vi.fn(),
}));
vi.mock("../api/action-log.js", () => ({ postActionBatch: vi.fn(() => Promise.resolve({ accepted: 0, duplicates: 0 })) }));
vi.mock("../hooks/use-trades-hall-venue.js", () => ({ useTradesHallVenue: () => true }));

const LAYOUT = "00000000-0000-4000-8000-00000000c0f1";
const OTHER = "00000000-0000-4000-8000-00000000c0f2";
const VENUE = "00000000-0000-4000-8000-0000000000a1";
const ME: AuthUser = { id: "user-planner", email: "planner@example.test", role: "planner", platformRole: "none", venueId: VENUE, name: "Planner" };
/** The Grand Hall as production stores its row. */
const HALL_ROW: Space = {
  id: "00000000-0000-4000-8000-000000000051", venueId: VENUE, name: "Grand Hall", slug: "grand-hall",
  widthM: "21.14", lengthM: "10.59", heightM: "7", floorPlanOutline: [...TRADES_HALL_ROOMS[0].floorPlanOutline],
};
/** The save's pause and the review's, which is as long, with a moment for the answers. */
const PAUSE_MS = GANGWAY_RECORD_DELAY_MS + 100;

/** A round whose outermost chair stands 0.8 m from the fireplace wall, one of the hall's gangways: one pinch. */
function roundByTheFireplace(prefix: string): readonly PlacedItem[] {
  const params = cardParamsFor("round");
  if (params === null) throw new Error("no round");
  let n = 0;
  const ids = (): string => { n += 1; return `${prefix}-0000-4000-8000-${String(n).padStart(12, "0")}`; };
  const reach = 0.915 + 0.05 + 0.58;
  return stampSetup(params, { x: -GRAND_HALL_RENDER_DIMENSIONS.width / 2 + 0.8 + reach, z: -2.6 }, 0, ids)
    .map((piece) => ({ ...piece, groupId: `${prefix}-0000-4000-9000-000000000000` }));
}

const ROUND = roundByTheFireplace("0a0a0a0a");
/** What the venue has decided about that pinch, as it is stored with the layout. */
const DECIDED: GangwayReview = {
  items: layoutGangwayReview(ROUND, GRAND_HALL_RENDER_DIMENSIONS, "grand-hall", null).items
    .map((item) => ({ ...item, status: "approved", reviewer: "Hall manager", decidedAt: "2026-12-01T10:00:00.000Z" })),
};

function layout(id: string, pieces: readonly PlacedItem[], review: GangwayReview | null): Configuration {
  return {
    id, spaceId: HALL_ROW.id, venueId: VENUE, userId: ME.id, name: "Wedding breakfast", isPublicPreview: false, revision: 2,
    updatedAt: "2026-12-01T20:00:00.000Z", metadata: review === null ? null : { gangwayReview: review },
    objects: pieces.map((piece): PlacedObject => stored(id, editorToBatch(placedItemToEditor(piece, undefined)), piece.id)),
  };
}

function stored(configurationId: string, sent: configApi.BatchObjectInput, id: string): PlacedObject {
  return {
    id, configurationId, assetDefinitionId: sent.assetDefinitionId,
    positionX: String(sent.positionX), positionY: String(sent.positionY), positionZ: String(sent.positionZ),
    rotationX: String(sent.rotationX), rotationY: String(sent.rotationY), rotationZ: String(sent.rotationZ),
    scale: String(sent.scale), sortOrder: sent.sortOrder, metadata: sent.metadata ?? null,
  };
}

const server = new Map<string, Configuration>();
const saves = (): number => vi.mocked(configApi.authBatchSave).mock.calls.length;
const reads = (): number => vi.mocked(configApi.getConfig).mock.calls.length;
/** Every review written, and to which layout. */
const written = (): readonly { readonly layout: string; readonly review: GangwayReview | null | undefined }[] => (
  vi.mocked(configApi.patchConfigMetadata).mock.calls.map(([id, metadata]) => ({ layout: id, review: metadata?.gangwayReview })));

function RoomSize(): null {
  usePlannerRoomDimensions();
  return null;
}

/** The planner, as far as saving goes; `room` is the 3D room, which the 2D plan takes the place of. */
function Planner({ room = true }: { readonly room?: boolean }): ReactElement {
  return <><EditorBridge />{room ? <RoomSize /> : null}</>;
}

async function open(id = LAYOUT): Promise<void> {
  await act(async () => { await useEditorStore.getState().loadConfiguration(id, true); });
  expect(useEditorStore.getState()).toMatchObject({ configId: id, error: null });
}

async function wait(ms: number): Promise<void> {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

/** The round, moved a centimetre as the 2D plan moves a table with its chairs: the pinch by the wall stays. */
function nudge(): void {
  const { objects, moveObjectsByDelta } = useEditorStore.getState();
  act(() => { moveObjectsByDelta(new Set(objects.map((object) => object.id)), 0.01, 0); });
}

/** The review the room as it now stands has, the venue's decisions kept. */
const roomsOwn = (): GangwayReview => layoutGangwayReview(
  usePlacementStore.getState().placedItems, useRoomDimensionsStore.getState().dimensions, useDoorClearSpaceStore.getState().recordedRoom, DECIDED);

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  localStorage.clear();
  server.clear();
  server.set(LAYOUT, layout(LAYOUT, ROUND, DECIDED));
  server.set(OTHER, layout(OTHER, roundByTheFireplace("0b0b0b0b"), null));
  vi.mocked(spacesApi.getSpace).mockReset().mockResolvedValue(HALL_ROW);
  vi.mocked(configApi.getConfig).mockReset().mockImplementation((id) => {
    const found = server.get(id);
    return found === undefined ? Promise.reject(new ApiError(404, "No layout", "NOT_FOUND")) : Promise.resolve(found);
  });
  // The layout's metadata as the API keeps it: what is written is what the next read gives back.
  vi.mocked(configApi.patchConfigMetadata).mockReset().mockImplementation((id, metadata) => {
    const held = server.get(id);
    if (held !== undefined) server.set(id, { ...held, metadata: { ...(held.metadata as Record<string, unknown> | null), ...metadata } });
    return Promise.resolve({ id });
  });
  vi.mocked(configApi.authBatchSave).mockReset().mockImplementation((id, batch, expected) => Promise.resolve({
    revision: expected + 1, objects: batch.map((piece, index) => stored(id, piece, piece.id ?? `stored-${String(index)}`)),
  }));
  useAuthStore.getState().setUser(ME);
  useEditorStore.getState().reset();
  useRoomDimensionsStore.setState({ dimensions: GRAND_HALL_RENDER_DIMENSIONS, roomId: null });
  useDoorClearSpaceStore.getState().setRecordedRoom(null);
  resetGangwayReviewRecordForTesting();
  __resetEditorBridgeMountCountForTests();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useEditorStore.getState().reset();
  useEditorStore.setState({ isOnline: true });
  useAuthStore.getState().setUser(null);
  resetGangwayReviewRecordForTesting();
  useDoorClearSpaceStore.getState().setRecordedRoom(null);
});

describe("the gangway review of a layout whose room has not been read", () => {
  it("is not written for work restored from this device as the layout opens, the room's read having failed", async () => {
    // Earlier: the round moved and the tab closed before the save; this device kept it.
    await open();
    nudge();
    expect(useEditorStore.getState().keptOnDevice).toBe(true);
    useEditorStore.getState().reset();
    vi.mocked(spacesApi.getSpace).mockRejectedValue(new Error("the room could not be read"));
    vi.mocked(configApi.getConfig).mockClear();

    render(<Planner />);
    await open();
    expect(useEditorStore.getState().restoredFromDevice).not.toBeNull();
    await wait(PAUSE_MS);

    expect(useEditorStore.getState()).toMatchObject({ space: null, spaceLoadFailed: true });
    expect(saves()).toBe(1);
    expect(reads()).toBe(1);
    expect(written()).toEqual([]);
  });

  it("waits for a room still being read, and then is the room's own, with the venue's decision kept", async () => {
    let readTheRoom: (row: Space) => void = () => undefined;
    vi.mocked(spacesApi.getSpace).mockReturnValue(new Promise((resolve) => { readTheRoom = resolve; }));
    render(<Planner />);
    await open();
    nudge();
    await wait(PAUSE_MS);
    expect(saves()).toBe(1);
    expect(written()).toEqual([]);

    await act(async () => { readTheRoom(HALL_ROW); await Promise.resolve(); });
    await wait(PAUSE_MS);

    expect(written()).toEqual([{ layout: LAYOUT, review: roomsOwn() }]);
    expect(written()[0]?.review?.items.map((item) => [item.gangway, item.status])).toEqual([["the fireplace wall", "approved"]]);
    expect(saves()).toBe(1);
  });

  it("waits for the 3D room to take the room's size, where the 2D plan was opened before the read came back", async () => {
    let readTheRoom: (row: Space) => void = () => undefined;
    vi.mocked(spacesApi.getSpace).mockReturnValue(new Promise((resolve) => { readTheRoom = resolve; }));
    const { rerender } = render(<Planner />);
    await open();
    rerender(<Planner room={false} />);
    await act(async () => { readTheRoom(HALL_ROW); await Promise.resolve(); });
    expect(useEditorStore.getState().space).toEqual(HALL_ROW);
    nudge();
    await wait(PAUSE_MS);
    expect(saves()).toBe(1);
    expect(written()).toEqual([]);

    rerender(<Planner />);
    await wait(PAUSE_MS);

    expect(written()).toEqual([{ layout: LAYOUT, review: roomsOwn() }]);
  });

  it("is forgotten when another layout is opened before the room is known", async () => {
    vi.mocked(spacesApi.getSpace).mockReturnValue(new Promise(() => undefined));
    render(<Planner />);
    await open();
    nudge();
    await wait(PAUSE_MS);
    vi.mocked(spacesApi.getSpace).mockResolvedValue(HALL_ROW);

    await open(OTHER);
    await wait(PAUSE_MS);

    expect(useEditorStore.getState().space).toEqual(HALL_ROW);
    expect(written()).toEqual([]);
  });
});

describe("the gangway review after a change the store saves", () => {
  it("is not worked out for the layout switched to inside the pause, which has had no change", async () => {
    render(<Planner />);
    await open();
    nudge();
    await wait(GANGWAY_RECORD_DELAY_MS - 1_000);

    await open(OTHER);
    await wait(PAUSE_MS);

    expect(written().filter((write) => write.layout === OTHER)).toEqual([]);
  });

  it("waits out the pause after the last move of several, then goes with the one save", async () => {
    render(<Planner />);
    await open();
    vi.mocked(configApi.getConfig).mockClear();
    nudge();
    await wait(2_000);
    nudge();
    await wait(2_900);
    expect([saves(), reads()]).toEqual([0, 0]);

    await wait(200);

    expect([saves(), reads()]).toEqual([1, 1]);
    expect(written()).toEqual([{ layout: LAYOUT, review: roomsOwn() }]);
  });

  it("goes with the changes of someone who signed in after the planner opened", async () => {
    useAuthStore.getState().setUser(null);
    render(<Planner />);
    await open();
    vi.mocked(configApi.getConfig).mockClear();
    act(() => { useAuthStore.getState().setUser(ME); });

    nudge();
    await wait(PAUSE_MS);

    expect([saves(), reads()]).toEqual([1, 1]);
  });

  it("follows an undo as well", async () => {
    render(<Planner />);
    await open();
    nudge();
    await wait(PAUSE_MS);
    expect(written()).toHaveLength(1);

    act(() => { useEditorStore.getState().undo(); });
    await wait(PAUSE_MS);

    expect(written()).toHaveLength(2);
    expect(written()[1]?.review).toEqual(roomsOwn());
  });

  it.each([
    ["failed", new ApiError(500, "Internal server error", "INTERNAL_ERROR")],
    ["was refused as it stands", new ApiError(422, "A piece stands outside the room", "VALIDATION_ERROR")],
    ["was refused while the venue reviews the layout", new ApiError(409, "Configuration is locked for editing in state 'submitted'.", "CONFIG_LOCKED")],
  ])("sends a save that %s once, not again for the review, and comes with the next one that lands", async (_how, refusal) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<Planner />);
    await open();
    vi.mocked(configApi.getConfig).mockClear();
    vi.mocked(configApi.authBatchSave).mockRejectedValueOnce(refusal);
    nudge();
    await wait(PAUSE_MS + 1_000);
    expect(useEditorStore.getState().saveError).not.toBeNull();
    expect([saves(), reads()]).toEqual([1, 0]);

    nudge();
    await wait(PAUSE_MS);

    expect([saves(), reads()]).toEqual([2, 1]);
    expect(written()).toEqual([{ layout: LAYOUT, review: roomsOwn() }]);
    log.mockRestore();
  });

  it("sends what was changed while a save was out, and then looks at the review, without waiting for another pause", async () => {
    render(<Planner />);
    await open();
    vi.mocked(configApi.getConfig).mockClear();
    let land: () => void = () => undefined;
    vi.mocked(configApi.authBatchSave).mockImplementationOnce((id, batch, expected) => new Promise((resolve) => {
      land = () => { resolve({ revision: expected + 1, objects: batch.map((piece, index) => stored(id, piece, piece.id ?? `stored-${String(index)}`)) }); };
    }));
    nudge();
    await wait(PAUSE_MS);
    expect([saves(), reads()]).toEqual([1, 0]);
    // Moved again while that save is out: the review asked for at the first move is still waiting for it.
    nudge();

    await act(async () => { land(); await Promise.resolve(); });
    await wait(200);

    expect([saves(), reads()]).toEqual([2, 1]);
    expect(written()).toEqual([{ layout: LAYOUT, review: roomsOwn() }]);
  });

  it("sends nothing while the device is offline", async () => {
    render(<Planner />);
    await open();
    vi.mocked(configApi.getConfig).mockClear();
    act(() => { useEditorStore.setState({ isOnline: false }); });

    nudge();
    await wait(PAUSE_MS);

    expect([saves(), reads()]).toEqual([0, 0]);
  });
});
