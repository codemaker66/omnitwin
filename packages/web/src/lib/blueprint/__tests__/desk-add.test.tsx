import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Space } from "../../../api/spaces.js";
import { DoorClearNotice } from "../../../components/editor/DoorClearNotice.js";
import { EditorBridge } from "../../../components/editor/EditorBridge.js";
import { usePlannerRoomDimensions } from "../../../hooks/use-planner-room-dimensions.js";
import { rememberTradesHallVenue, resetTradesHallVenueReads } from "../../../hooks/use-trades-hall-venue.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { usePlacementNoticeStore } from "../../../stores/placement-notice-store.js";
import { usePlacementStore } from "../../../stores/placement-store.js";
import { usePlannerEventStore } from "../../../stores/planner-event-store.js";
import { registerStoreStock } from "../../card-stock.js";
import { getCatalogueItemBySlug } from "../../catalogue.js";
import { GRAND_HALL_DOOR_CLEAR_SPACES } from "../../door-clear-spaces.js";
import { setLayoutTimelineMutationLock } from "../../layout-timeline-preview-lock.js";
import { adaptEditorStateToBlueprintScene } from "../adapt.js";
import { addDeskFurniture } from "../desk-add.js";

const hall: Space = {
  id: "e1818d7b-1979-4a3f-9222-3f3d55386c6a", venueId: "0230fff0-eadb-4751-97ba-e6f0030d5da8",
  name: "Grand Hall", slug: "grand-hall", widthM: "21.14", lengthM: "10.59", heightM: "6.7", floorPlanOutline: [],
};
const save = vi.fn(() => Promise.resolve(true));
const originalSave = useEditorStore.getState().saveToServer;

function Plan() {
  usePlannerRoomDimensions();
  return <><EditorBridge /><DoorClearNotice /></>;
}

async function openRoom(space = hall) {
  rememberTradesHallVenue(space.venueId, true);
  useEditorStore.setState({
    configId: "c8ec82c2-9db0-4492-9c3c-05c05bacb336", configRevision: 1, spaceId: space.id,
    venueId: space.venueId, space, saveToServer: save, isPublicPreview: true, isOnline: true,
  });
  render(<Plan />);
  await act(() => Promise.resolve());
  return adaptEditorStateToBlueprintScene({ space, objects: [], lastSavedAt: null }).room;
}

function add(...args: Parameters<typeof addDeskFurniture>): ReturnType<typeof addDeskFurniture> {
  let result: ReturnType<typeof addDeskFurniture> = { ok: false, message: "No result" };
  act(() => { result = addDeskFurniture(...args); });
  return result;
}

beforeEach(() => {
  vi.useFakeTimers();
  save.mockClear();
});

afterEach(() => {
  cleanup();
  setLayoutTimelineMutationLock(false);
  useEditorStore.getState().reset();
  useEditorStore.setState({ saveToServer: originalSave });
  usePlacementStore.setState({ placedItems: [] });
  usePlannerEventStore.getState().setEventKind(null);
  usePlacementNoticeStore.getState().dismiss();
  resetTradesHallVenueReads();
  vi.useRealTimers();
});

describe("adding furniture when the first view opened is the 2D plan", () => {
  it("places the round and its chairs in one undo step and schedules a single save", async () => {
    const room = await openRoom();
    const result = add("round-table-6ft", { x: room.widthM / 2, y: room.lengthM / 2 }, room);
    const { objects, isDirty } = useEditorStore.getState();
    expect(result).toEqual({ ok: true, id: objects[0]?.id });
    expect(objects).toHaveLength(9);
    expect(objects[0]).toMatchObject({
      positionX: 0, positionZ: 0, assetDefinitionId: getCatalogueItemBySlug("round-table-6ft")?.id,
    });
    expect(objects[0]?.groupId).toBeTruthy();
    expect(new Set(objects.map((p) => p.groupId)).size).toBe(1);
    expect(isDirty).toBe(true);
    expect(save).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(3001); });
    expect(save).toHaveBeenCalledTimes(1);

    expect(add("banquet-chair", { x: 2, y: 2 }, room).ok).toBe(true);
    act(() => { useEditorStore.getState().undo(); });
    expect(useEditorStore.getState().objects).toEqual(objects);
    act(() => { useEditorStore.getState().undo(); });
    expect(useEditorStore.getState().objects).toEqual([]);
    expect(usePlacementStore.getState().placedItems).toEqual([]);
  });

  it.each([
    ["round-table-6ft", 12], ["round-table-6ft", 0], ["trestle-6ft", 8],
    ["trestle-6ft", 0], ["poseur-table", 0], ["bar-counter", 0],
  ] as const)("places %s with exactly %i chairs", async (piece, chairs) => {
    const room = await openRoom();
    expect(add(piece, { x: 5, y: 5 }, room, chairs).ok).toBe(true);
    const { objects } = useEditorStore.getState();
    expect(objects).toHaveLength(chairs + 1);
    expect(objects[0]?.assetDefinitionId).toBe(getCatalogueItemBySlug(piece)?.id);
  });

  it("keeps a new group after all earlier tables when the saved plan reloads in sort order", async () => {
    const room = await openRoom();
    expect(add("round-table-6ft", { x: 5, y: 5 }, room).ok).toBe(true);
    const first = useEditorStore.getState().objects.map((object, index) => ({ ...object, sortOrder: 12 + index }));
    act(() => { useEditorStore.setState({ objects: first }); });
    expect(add("round-table-6ft", { x: 12, y: 5 }, room).ok).toBe(true);
    const { objects } = useEditorStore.getState();
    expect(objects.slice(0, first.length)).toEqual(first);
    expect(new Set(objects.map(object => object.sortOrder)).size).toBe(objects.length);
    expect([...objects].reverse().sort((a, b) => a.sortOrder - b.sortOrder)).toEqual(objects);
  });

  it("matches a loose chair to the event's table chairs", async () => {
    const room = await openRoom();
    usePlannerEventStore.getState().setEventKind("wedding");
    expect(add("round-table-6ft", { x: 5, y: 5 }, room, 10).ok).toBe(true);
    expect(add("banquet-chair", { x: 9, y: 5 }, room).ok).toBe(true);
    const chairs = useEditorStore.getState().objects.slice(1);
    expect(chairs).toHaveLength(11);
    expect(chairs.every((chair) => chair.assetDefinitionId === getCatalogueItemBySlug("chiavari-chair")?.id)).toBe(true);
  });

  it("checks the full set against walls, existing pieces, and the venue's stock", async () => {
    const room = await openRoom();
    const centre = { x: 5, y: 5 };
    const table = getCatalogueItemBySlug("round-table-6ft");
    if (!table) throw new Error("Missing round table");
    const release = registerStoreStock(() => new Map([[table.id, 0]]));
    try {
      expect(add("round-table-6ft", centre, room).ok).toBe(false);
    } finally {
      release();
    }
    expect(add("round-table-6ft", { x: 1.05, y: 5 }, room).ok).toBe(false);
    expect(useEditorStore.getState().objects).toEqual([]);
    expect(add("round-table-6ft", { x: 1.05, y: 5 }, room, 0).ok).toBe(true);
    expect(add("banquet-chair", { x: 1.05, y: 5 }, room).ok).toBe(false);
    expect(useEditorStore.getState().objects).toHaveLength(1);
  });

  it("honours the offset corner and cutout of a stored floor outline", async () => {
    const room = await openRoom({
      ...hall, name: "Studio", slug: "studio", widthM: "8", lengthM: "8",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 8, y: 0 }, { x: 8, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 8 }, { x: 0, y: 8 }],
    });
    expect(add("banquet-chair", { x: 6, y: 6 }, room).ok).toBe(false);
    expect(add("banquet-chair", { x: 1.5, y: 6 }, room).ok).toBe(true);
    expect(useEditorStore.getState().objects[0]).toMatchObject({ positionX: 1.5, positionZ: 6 });
  });

  it("allows a manual door placement, names the affected door and can move the piece clear", async () => {
    const room = await openRoom();
    const main = GRAND_HALL_DOOR_CLEAR_SPACES.find((door) => door.id === "door-main");
    if (!main) throw new Error("Missing main door");
    const { minX, maxX, minZ, maxZ } = main.rect;
    const point = { x: (room.widthM + minX + maxX) / 2, y: (room.lengthM + minZ + maxZ) / 2 };
    expect(add("banquet-chair", point, room).ok).toBe(true);
    expect(screen.getByTestId("door-clear-notice-line").textContent).toContain("main door");
    fireEvent.click(screen.getByTestId("door-clear-notice-move"));
    expect(screen.queryByTestId("door-clear-notice-line")).toBeNull();
    expect(useEditorStore.getState().objects).toHaveLength(1);
  });

  it("refuses bad input, a stale floor, a timeline preview and read-only review", async () => {
    const room = await openRoom();
    const point = { x: 5, y: 5 };
    expect(add("round-table-6ft", point, room, 13).ok).toBe(false);
    expect(add("trestle-6ft", point, room, 1.5).ok).toBe(false);
    expect(add("banquet-chair", point, room, 1).ok).toBe(false);
    expect(add("banquet-chair", { x: NaN, y: 5 }, room).ok).toBe(false);
    expect(add("banquet-chair", point, { ...room, widthM: room.widthM + 1 }).ok).toBe(false);
    act(() => { setLayoutTimelineMutationLock(true); });
    expect(add("banquet-chair", point, room).ok).toBe(false);
    act(() => {
      setLayoutTimelineMutationLock(false);
      useEditorStore.setState({ reviewLockRefused: true });
    });
    expect(add("banquet-chair", point, room).ok).toBe(false);
    expect(useEditorStore.getState().objects).toEqual([]);
    expect(useEditorStore.getState().isDirty).toBe(false);
  });

  it("does not replay stale placements while undo is crossing the bridge", async () => {
    const room = await openRoom();
    expect(add("banquet-chair", { x: 5, y: 5 }, room).ok).toBe(true);
    act(() => {
      useEditorStore.getState().undo();
      expect(addDeskFurniture("bar-counter", { x: 10, y: 5 }, room).ok).toBe(false);
    });
    expect(useEditorStore.getState().objects).toEqual([]);
    expect(add("bar-counter", { x: 10, y: 5 }, room).ok).toBe(true);
    expect(useEditorStore.getState().objects).toHaveLength(1);
  });
});
