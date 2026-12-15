import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { subscribeFurniturePlaced, usePlacementStore } from "../placement-store.js";
import { usePlacementNoticeStore } from "../placement-notice-store.js";
import { capReachedLine } from "../../lib/placement-cap.js";
import { createTableGroup } from "../../lib/table-group.js";
import { seatingCountsFromPlacedItems } from "../../lib/seating-counts.js";
import { setLayoutTimelineMutationLock } from "../../lib/layout-timeline-preview-lock.js";
import {
  resetPlacedIdCounter,
  GRID_SPACING_RENDER,
  createPlacedItem,
  getGroupMemberIds,
} from "../../lib/placement.js";
import { getCatalogueItemBySlug } from "../../lib/catalogue.js";
import { useRoomDimensionsStore } from "../room-dimensions-store.js";

const tableId = "round-table-6ft";
const chairId = getCatalogueItemBySlug("banquet-chair")?.id ?? "missing-chair-id";
const automaticChairId = getCatalogueItemBySlug("burgess-turini-18-3")?.id ?? "missing-turini-id";
const platformId = "platform";
const projectorId = "projector";
const micStandId = "mic-stand";
const poseurId = "poseur-table";
const blackPoseurId = "poseur-table-black";
const whitePoseurId = "poseur-table-white";
const tableDressingApplicatorIds = [
  getCatalogueItemBySlug("black-table-cloth")?.id ?? "missing-black-table-cloth",
  getCatalogueItemBySlug("white-table-cloth")?.id ?? "missing-white-table-cloth",
  getCatalogueItemBySlug("dinner-place-setting")?.id ?? "missing-dinner-place-setting",
] as const;

function resetStore(): void {
  resetPlacedIdCounter();
  usePlacementStore.setState({
    placedItems: [],
    ghostPosition: null,
    ghostValid: false,
    ghostInvalidReason: null,
    snapEnabled: true,
  });
}

beforeEach(resetStore);

// ---------------------------------------------------------------------------
// Place items
// ---------------------------------------------------------------------------

describe("placeItem", () => {
  it("adds an item to placedItems", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    expect(usePlacementStore.getState().placedItems).toHaveLength(1);
  });

  it("placed item has correct catalogueItemId", () => {
    usePlacementStore.getState().placeItem(tableId, 5, -3);
    const item = usePlacementStore.getState().placedItems[0];
    expect(item?.catalogueItemId).toBe(tableId);
  });

  it("snaps to grid when snapEnabled", () => {
    usePlacementStore.getState().placeItem(tableId, 0.1, 0.1);
    const item = usePlacementStore.getState().placedItems[0];
    expect(item?.x).toBe(0);
    expect(item?.z).toBe(0);
  });

  it("does not snap when snapEnabled is false", () => {
    usePlacementStore.getState().toggleSnap();
    usePlacementStore.getState().placeItem(tableId, 0.1, 0.1);
    const item = usePlacementStore.getState().placedItems[0];
    expect(item?.x).toBe(0.1);
    expect(item?.z).toBe(0.1);
  });

  it("multiple items have unique IDs", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    usePlacementStore.getState().placeItem(chairId, 4, 4);
    const items = usePlacementStore.getState().placedItems;
    expect(items).toHaveLength(2);
    expect(items[0]?.id).not.toBe(items[1]?.id);
  });

  it("rejects standalone table-dressing applicators by canonical UUID and slug", () => {
    const applicatorSlugs = [
      "black-table-cloth",
      "white-table-cloth",
      "dinner-place-setting",
    ] as const;

    for (const id of [...tableDressingApplicatorIds, ...applicatorSlugs]) {
      usePlacementStore.getState().placeItem(id, 0, 0);
    }

    expect(usePlacementStore.getState().placedItems).toHaveLength(0);
  });

  it("rejects table-dressing applicators from every bulk placement entry point", () => {
    for (const id of tableDressingApplicatorIds) {
      expect(usePlacementStore.getState().placeChairBrush(id, 0, 0, 4, 0)).toEqual([]);
      usePlacementStore.getState().placeTableGroup(id, 0, 0, 0, 8);
      usePlacementStore.getState().autoArrangeBanquet(id, 80, 8);
      usePlacementStore.getState().autoArrangeTheatre(id, 80);
    }

    expect(usePlacementStore.getState().placedItems).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Chair brush
// ---------------------------------------------------------------------------

describe("placeChairBrush", () => {
  it("places a clean row of chairs from a floor drag", () => {
    const ids = usePlacementStore.getState().placeChairBrush(
      chairId,
      0,
      0,
      GRID_SPACING_RENDER * 5,
      0,
      0,
    );

    expect(ids.length).toBeGreaterThan(4);
    const items = usePlacementStore.getState().placedItems;
    expect(items.map((item) => item.id)).toEqual(ids);
    expect(items.every((item) => item.catalogueItemId === chairId)).toBe(true);
    expect(new Set(items.map((item) => item.z)).size).toBe(1);
  });

  it("places a block of chairs from a diagonal area drag", () => {
    const ids = usePlacementStore.getState().placeChairBrush(
      chairId,
      0,
      0,
      GRID_SPACING_RENDER * 4,
      GRID_SPACING_RENDER * 4,
      0,
    );

    expect(ids.length).toBeGreaterThan(9);
    const items = usePlacementStore.getState().placedItems;
    expect(new Set(items.map((item) => item.x)).size).toBeGreaterThan(2);
    expect(new Set(items.map((item) => item.z)).size).toBeGreaterThan(2);
  });

  it("ignores non-chair catalogue items", () => {
    const ids = usePlacementStore.getState().placeChairBrush(
      tableId,
      0,
      0,
      GRID_SPACING_RENDER * 4,
      0,
      0,
    );

    expect(ids).toHaveLength(0);
    expect(usePlacementStore.getState().placedItems).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Remove items
// ---------------------------------------------------------------------------

describe("removeItem", () => {
  it("removes an item by ID", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    const id = usePlacementStore.getState().placedItems[0]?.id ?? "";
    usePlacementStore.getState().removeItem(id);
    expect(usePlacementStore.getState().placedItems).toHaveLength(0);
  });

  it("does nothing for unknown ID", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    usePlacementStore.getState().removeItem("nonexistent");
    expect(usePlacementStore.getState().placedItems).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// Move items
// ---------------------------------------------------------------------------

describe("moveItem", () => {
  it("updates position of an item", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    const id = usePlacementStore.getState().placedItems[0]?.id ?? "";
    usePlacementStore.getState().moveItem(id, GRID_SPACING_RENDER, GRID_SPACING_RENDER);
    const moved = usePlacementStore.getState().placedItems[0];
    expect(moved?.x).toBe(GRID_SPACING_RENDER);
    expect(moved?.z).toBe(GRID_SPACING_RENDER);
  });

  it("snaps moved position to grid", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    const id = usePlacementStore.getState().placedItems[0]?.id ?? "";
    usePlacementStore.getState().moveItem(id, 0.1, 0.1);
    const moved = usePlacementStore.getState().placedItems[0];
    expect(moved?.x).toBe(0);
    expect(moved?.z).toBe(0);
  });

  it("keeps a moved mic stand on the floor over a table but raises it onto a platform", () => {
    const table = createPlacedItem(tableId, 0, 0);
    const platform = createPlacedItem(platformId, GRID_SPACING_RENDER * 3, 0);
    const micStand = createPlacedItem(micStandId, GRID_SPACING_RENDER * 6, 0);
    usePlacementStore.setState({ placedItems: [table, platform, micStand] });

    usePlacementStore.getState().moveItem(micStand.id, 0, 0);
    expect(usePlacementStore.getState().placedItems.find((item) => item.id === micStand.id)?.y).toBe(0);

    usePlacementStore.getState().moveItem(micStand.id, GRID_SPACING_RENDER * 3, 0);
    expect(usePlacementStore.getState().placedItems.find((item) => item.id === micStand.id)?.y).toBeCloseTo(0.4);
  });
});

// ---------------------------------------------------------------------------
// Rotate items
// ---------------------------------------------------------------------------

describe("rotateItem", () => {
  it("updates rotation of an item", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    const id = usePlacementStore.getState().placedItems[0]?.id ?? "";
    usePlacementStore.getState().rotateItem(id, Math.PI / 4);
    const rotated = usePlacementStore.getState().placedItems[0];
    expect(rotated?.rotationY).toBe(Math.PI / 4);
  });
});

// ---------------------------------------------------------------------------
// Label items
// ---------------------------------------------------------------------------

describe("setItemLabel", () => {
  it("sets and trims a hallkeeper-visible item label", () => {
    usePlacementStore.getState().placeItem(chairId, 0, 0);
    const id = usePlacementStore.getState().placedItems[0]?.id ?? "";

    usePlacementStore.getState().setItemLabel(id, "  Bride  ");

    expect(usePlacementStore.getState().placedItems[0]?.label).toBe("Bride");
  });

  it("cuts a long label on a whole character, never leaving half of an emoji", () => {
    usePlacementStore.getState().placeItem(chairId, 0, 0);
    const id = usePlacementStore.getState().placedItems[0]?.id ?? "";

    usePlacementStore.getState().setItemLabel(id, `${"B".repeat(79)}\u{1F95C}`);

    expect(usePlacementStore.getState().placedItems[0]?.label).toBe("B".repeat(79));
  });

  it("clears a label", () => {
    usePlacementStore.getState().placeItem(chairId, 0, 0);
    const id = usePlacementStore.getState().placedItems[0]?.id ?? "";

    usePlacementStore.getState().setItemLabel(id, "Bride");
    usePlacementStore.getState().setItemLabel(id, "");

    expect(usePlacementStore.getState().placedItems[0]?.label).toBe("");
  });

  it("leaves state untouched for an unchanged label", () => {
    usePlacementStore.getState().placeItem(chairId, 0, 0);
    const id = usePlacementStore.getState().placedItems[0]?.id ?? "";
    const itemsBefore = usePlacementStore.getState().placedItems;

    usePlacementStore.getState().setItemLabel(id, "");

    // Must not mint a new array — EditorBridge mirrors placedItems into the
    // undo timeline, so a no-op label set must not create a history entry.
    expect(usePlacementStore.getState().placedItems).toBe(itemsBefore);
  });
});

// ---------------------------------------------------------------------------
// Table dressing
// ---------------------------------------------------------------------------

describe("table dressing", () => {
  it("applies a white cloth to multiple selected tables", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    usePlacementStore.getState().placeItem(tableId, GRID_SPACING_RENDER * 2, 0);
    usePlacementStore.getState().placeItem(chairId, GRID_SPACING_RENDER * 4, 0);
    const items = usePlacementStore.getState().placedItems;
    const ids = new Set(items.map((item) => item.id));

    usePlacementStore.getState().applyTableCloth(ids, "white");

    const after = usePlacementStore.getState().placedItems;
    const tables = after.filter((item) => item.catalogueItemId === tableId);
    expect(tables).toHaveLength(2);
    for (const table of tables) {
      expect(table.clothed).toBe(true);
      expect(table.clothStyle).toBe("white");
    }
    const chair = after.find((item) => item.catalogueItemId === chairId);
    expect(chair?.clothed).toBe(false);
    expect(chair?.clothStyle).toBeNull();
  });

  it("applies dinner table settings to selected tables only", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    usePlacementStore.getState().placeItem(chairId, GRID_SPACING_RENDER * 2, 0);
    const ids = new Set(usePlacementStore.getState().placedItems.map((item) => item.id));

    usePlacementStore.getState().applyTableSetting(ids, "dinner");

    const table = usePlacementStore.getState().placedItems.find((item) => item.catalogueItemId === tableId);
    const chair = usePlacementStore.getState().placedItems.find((item) => item.catalogueItemId === chairId);
    expect(table?.tableSetting).toBe("dinner");
    expect(chair?.tableSetting).toBeNull();
  });

  it("allows poseur linen but refuses dinner place settings", () => {
    usePlacementStore.getState().placeItem(poseurId, 0, 0);
    const poseur = usePlacementStore.getState().placedItems[0];
    expect(poseur).toBeDefined();
    if (poseur === undefined) return;
    const ids = new Set([poseur.id]);

    usePlacementStore.getState().applyTableCloth(ids, "white");
    usePlacementStore.getState().applyTableSetting(ids, "dinner");

    const after = usePlacementStore.getState().placedItems[0];
    expect(after?.clothed).toBe(true);
    expect(after?.clothStyle).toBe("white");
    expect(after?.tableSetting).toBeNull();
  });

  it.each([blackPoseurId, whitePoseurId])(
    "refuses to double-dress intrinsic linen variant %s",
    (catalogueItemId) => {
      usePlacementStore.getState().placeItem(catalogueItemId, 0, 0);
      const before = usePlacementStore.getState().placedItems;
      const placed = before[0];
      expect(placed).toBeDefined();
      if (placed === undefined) return;

      usePlacementStore.getState().applyTableCloth(new Set([placed.id]), "white");
      usePlacementStore.getState().toggleCloth(placed.id);

      expect(usePlacementStore.getState().placedItems).toBe(before);
      expect(usePlacementStore.getState().placedItems[0]).toMatchObject({
        clothed: false,
        clothStyle: null,
      });
    },
  );

  it("toggleCloth preserves legacy keyboard behavior with a black cloth", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    const id = usePlacementStore.getState().placedItems[0]?.id ?? "";

    usePlacementStore.getState().toggleCloth(id);
    expect(usePlacementStore.getState().placedItems[0]?.clothed).toBe(true);
    expect(usePlacementStore.getState().placedItems[0]?.clothStyle).toBe("black");

    usePlacementStore.getState().toggleCloth(id);
    expect(usePlacementStore.getState().placedItems[0]?.clothed).toBe(false);
    expect(usePlacementStore.getState().placedItems[0]?.clothStyle).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Ghost
// ---------------------------------------------------------------------------

describe("ghost", () => {
  it("starts with no ghost", () => {
    expect(usePlacementStore.getState().ghostPosition).toBeNull();
    expect(usePlacementStore.getState().ghostValid).toBe(false);
  });

  it("updateGhost sets position and validity", () => {
    usePlacementStore.getState().updateGhost(0, 0, tableId);
    expect(usePlacementStore.getState().ghostPosition).not.toBeNull();
    expect(usePlacementStore.getState().ghostValid).toBe(true);
  });

  it("updateGhost leaves the store alone when the ghost would land where it stands", () => {
    usePlacementStore.getState().updateGhost(0, 0, tableId);
    const position = usePlacementStore.getState().ghostPosition;
    let notifications = 0;
    const unsubscribe = usePlacementStore.subscribe(() => { notifications += 1; });
    // A pointer that moves within one grid cell snaps to the same spot.
    usePlacementStore.getState().updateGhost(0.01, -0.01, tableId);
    expect(notifications).toBe(0);
    expect(usePlacementStore.getState().ghostPosition).toBe(position);
    usePlacementStore.getState().updateGhost(GRID_SPACING_RENDER * 3, 0, tableId);
    unsubscribe();
    expect(notifications).toBe(1);
  });

  it("updateGhost with out-of-bounds position marks invalid", () => {
    usePlacementStore.getState().updateGhost(999, 999, tableId);
    expect(usePlacementStore.getState().ghostValid).toBe(false);
  });

  it("updateGhost with unknown catalogue item marks invalid", () => {
    usePlacementStore.getState().updateGhost(0, 0, "nonexistent-id");
    expect(usePlacementStore.getState().ghostValid).toBe(false);
  });

  it("previews a mic stand as a floor collision on a table while a projector rests on top", () => {
    usePlacementStore.setState({ placedItems: [createPlacedItem(tableId, 0, 0)] });

    usePlacementStore.getState().updateGhost(0, 0, micStandId);
    expect(usePlacementStore.getState().ghostPosition?.[1]).toBe(0);
    expect(usePlacementStore.getState().ghostValid).toBe(false);

    usePlacementStore.getState().updateGhost(0, 0, projectorId);
    expect(usePlacementStore.getState().ghostPosition?.[1]).toBeCloseTo(0.76);
    expect(usePlacementStore.getState().ghostValid).toBe(true);
  });

  it("clearGhost resets ghost state", () => {
    usePlacementStore.getState().updateGhost(0, 0, tableId);
    usePlacementStore.getState().clearGhost();
    expect(usePlacementStore.getState().ghostPosition).toBeNull();
    expect(usePlacementStore.getState().ghostValid).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Snap toggle
// ---------------------------------------------------------------------------

describe("toggleSnap", () => {
  it("toggles snap enabled", () => {
    expect(usePlacementStore.getState().snapEnabled).toBe(true);
    usePlacementStore.getState().toggleSnap();
    expect(usePlacementStore.getState().snapEnabled).toBe(false);
    usePlacementStore.getState().toggleSnap();
    expect(usePlacementStore.getState().snapEnabled).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// clearAll
// ---------------------------------------------------------------------------

describe("clearAll", () => {
  it("removes all items and ghost", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    usePlacementStore.getState().placeItem(chairId, 4, 4);
    usePlacementStore.getState().updateGhost(2, 2, tableId);
    usePlacementStore.getState().clearAll();
    expect(usePlacementStore.getState().placedItems).toHaveLength(0);
    expect(usePlacementStore.getState().ghostPosition).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Remove multiple items
// ---------------------------------------------------------------------------

describe("removeItems", () => {
  it("removes multiple items at once", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    usePlacementStore.getState().placeItem(chairId, 4, 4);
    const ids = new Set(usePlacementStore.getState().placedItems.map((i) => i.id));
    usePlacementStore.getState().removeItems(ids);
    expect(usePlacementStore.getState().placedItems).toHaveLength(0);
  });

  it("only removes specified items", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    usePlacementStore.getState().placeItem(chairId, 4, 4);
    const firstId = usePlacementStore.getState().placedItems[0]?.id ?? "";
    usePlacementStore.getState().removeItems(new Set([firstId]));
    expect(usePlacementStore.getState().placedItems).toHaveLength(1);
    expect(usePlacementStore.getState().placedItems[0]?.catalogueItemId).toBe(chairId);
  });

  it("does nothing for empty set", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    usePlacementStore.getState().removeItems(new Set());
    expect(usePlacementStore.getState().placedItems).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// placeTableGroup on platforms
// ---------------------------------------------------------------------------

describe("placeTableGroup on platforms", () => {
  /** Place a platform directly into state at the given position. */
  function seedPlatform(x: number, z: number): void {
    const item = createPlacedItem(platformId, x, z, 0, null, 0);
    usePlacementStore.setState({
      placedItems: [...usePlacementStore.getState().placedItems, item],
    });
  }

  it("table placed on platform gets surface Y > 0", () => {
    // Platform at origin — table centre is within platform footprint
    seedPlatform(0, 0);
    usePlacementStore.getState().placeTableGroup(tableId, 0, 0, 0, 4);
    const items = usePlacementStore.getState().placedItems;
    // 1 platform + 1 table + 4 chairs = 6
    expect(items).toHaveLength(6);
    // Table should be at platform surface height (0.4)
    const table = items.find((i) => i.catalogueItemId === tableId);
    expect(table).toBeDefined();
    expect(table?.y).toBeCloseTo(0.4);
  });

  it("chairs off the platform edge get floor-level Y", () => {
    // Single narrow platform — some chairs will extend beyond its footprint
    seedPlatform(0, 0);
    usePlacementStore.getState().placeTableGroup(tableId, 0, 0, 0, 8);
    const items = usePlacementStore.getState().placedItems;
    const chairs = items.filter((i) => i.catalogueItemId === automaticChairId);
    // At least some chairs should be off the platform
    const onPlatform = chairs.filter((c) => c.y > 0);
    const onFloor = chairs.filter((c) => c.y === 0);
    // With a single platform, we expect some chairs on platform, some on floor
    expect(onPlatform.length + onFloor.length).toBe(8);
    // Not all at the same height (the whole point of per-chair surface height)
    expect(onFloor.length).toBeGreaterThan(0);
  });

  it("does not remove existing platforms when adding table group", () => {
    seedPlatform(0, 0);
    seedPlatform(4.88, 0);
    const countBefore = usePlacementStore.getState().placedItems.length;
    expect(countBefore).toBe(2);
    usePlacementStore.getState().placeTableGroup(tableId, 2, 0, 0, 6);
    const items = usePlacementStore.getState().placedItems;
    // 2 platforms + 1 table + 6 chairs = 9
    expect(items).toHaveLength(9);
    const platforms = items.filter((i) => i.catalogueItemId === platformId);
    expect(platforms).toHaveLength(2);
  });

  it("does not turn a table-dressing applicator into an auto-placed table group", () => {
    for (const id of tableDressingApplicatorIds) {
      usePlacementStore.getState().placeTableGroup(id, 0, 0, 0, 8);
    }

    expect(usePlacementStore.getState().placedItems).toHaveLength(0);
  });
});

describe("candidate-aware surface placement", () => {
  it("places a mic stand on a platform but never floats it on a table", () => {
    usePlacementStore.setState({ placedItems: [createPlacedItem(tableId, 0, 0)] });
    usePlacementStore.getState().placeItem(micStandId, 0, 0);
    expect(usePlacementStore.getState().placedItems.at(-1)?.y).toBe(0);

    resetStore();
    usePlacementStore.setState({ placedItems: [createPlacedItem(platformId, 0, 0)] });
    usePlacementStore.getState().placeItem(micStandId, 0, 0);
    expect(usePlacementStore.getState().placedItems.at(-1)?.y).toBeCloseTo(0.4);
  });

  it("keeps explicitly table-mountable AV on the tabletop", () => {
    usePlacementStore.setState({ placedItems: [createPlacedItem(tableId, 0, 0)] });
    usePlacementStore.getState().placeItem(projectorId, 0, 0);

    expect(usePlacementStore.getState().placedItems.at(-1)?.y).toBeCloseTo(0.76);
  });
});

// ---------------------------------------------------------------------------
// moveItemsByDelta
// ---------------------------------------------------------------------------

describe("moveItemsByDelta", () => {
  it("moves items by a uniform delta without snapping", () => {
    usePlacementStore.getState().toggleSnap(); // disable snap
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    usePlacementStore.getState().placeItem(chairId, 1, 1);
    const ids = new Set(usePlacementStore.getState().placedItems.map((i) => i.id));
    // Capture the resting positions rather than assuming them: placeItem
    // nudges an item clear of anything it would overlap, so the absolute
    // coordinates depend on furniture footprints. The property under test is
    // that EVERY selected item moves by the same delta, which holds whatever
    // those footprints are.
    const before = usePlacementStore.getState().placedItems.map((i) => ({ x: i.x, z: i.z }));
    usePlacementStore.getState().moveItemsByDelta(ids, 0.5, 0.5);
    const items = usePlacementStore.getState().placedItems;

    expect(items).toHaveLength(before.length);
    items.forEach((item, index) => {
      expect(item.x).toBeCloseTo((before[index]?.x ?? 0) + 0.5);
      expect(item.z).toBeCloseTo((before[index]?.z ?? 0) + 0.5);
    });
  });

  it("does nothing for empty set", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    usePlacementStore.getState().moveItemsByDelta(new Set(), 5, 5);
    expect(usePlacementStore.getState().placedItems[0]?.x).toBe(0);
  });

  it("moves a whole layout without rescanning it for every moving item", () => {
    /** Counts membership tests: the surface scan asks one per item it visits. */
    class CountingSet extends Set<string> {
      hasCalls = 0;
      override has(value: string): boolean {
        this.hasCalls += 1;
        return super.has(value);
      }
    }
    const items = Array.from({ length: 300 }, (_unused, index) =>
      createPlacedItem(index % 2 === 0 ? tableId : chairId, (index % 20) * 3, Math.floor(index / 20) * 3));
    usePlacementStore.setState({ placedItems: items });
    const ids = new CountingSet(items.map((item) => item.id));

    usePlacementStore.getState().moveItemsByDelta(ids, 0.5, -0.25);

    // One pass to find what stays put and one to move: linear. Rescanning the
    // layout per moving item would ask 300 × 300 times.
    expect(ids.hasCalls).toBeLessThanOrEqual(2 * items.length);
    const moved = usePlacementStore.getState().placedItems;
    moved.forEach((item, index) => {
      expect(item.x).toBe((items[index]?.x ?? Number.NaN) + 0.5);
      expect(item.z).toBe((items[index]?.z ?? Number.NaN) - 0.25);
      expect(item.y).toBe(0);
    });
  });

  it("lands moving items on stationary surfaces only", () => {
    const platformX = GRID_SPACING_RENDER * 3;
    const stationaryPlatform = createPlacedItem(platformId, platformX, 0);
    const movingPlatform = createPlacedItem(platformId, -platformX, 0);
    const micStand = createPlacedItem(micStandId, GRID_SPACING_RENDER * 6, 0);
    usePlacementStore.setState({ placedItems: [stationaryPlatform, movingPlatform, micStand] });

    usePlacementStore.getState().moveItemsByDelta(
      new Set([micStand.id, movingPlatform.id]),
      platformX - micStand.x,
      0,
    );

    const after = usePlacementStore.getState().placedItems;
    expect(after.find((item) => item.id === micStand.id)?.y).toBeCloseTo(0.4);
    expect(after.find((item) => item.id === movingPlatform.id)?.y).toBe(0);
    expect(after.find((item) => item.id === stationaryPlatform.id)).toBe(stationaryPlatform);
  });

  it("recomputes mic-stand support policy for the fluid drag commit path", () => {
    const table = createPlacedItem(tableId, 0, 0);
    const platformX = GRID_SPACING_RENDER * 3;
    const platform = createPlacedItem(platformId, platformX, 0);
    const startX = GRID_SPACING_RENDER * 6;
    const micStand = createPlacedItem(micStandId, startX, 0);
    usePlacementStore.setState({ placedItems: [table, platform, micStand] });

    usePlacementStore.getState().moveItemsByDelta(new Set([micStand.id]), -startX, 0);
    expect(usePlacementStore.getState().placedItems.find((item) => item.id === micStand.id)?.y).toBe(0);

    usePlacementStore.getState().moveItemsByDelta(new Set([micStand.id]), platformX, 0);
    expect(usePlacementStore.getState().placedItems.find((item) => item.id === micStand.id)?.y).toBeCloseTo(0.4);
  });
});

// ---------------------------------------------------------------------------
// Table/chair group integrity
// ---------------------------------------------------------------------------

describe("table group integrity", () => {
  it("moves every labelled chair with a dragged table", () => {
    const store = usePlacementStore.getState();
    store.placeTableGroup(tableId, 0, 0, 0, 10);
    const initialItems = usePlacementStore.getState().placedItems;
    const table = initialItems.find((item) => item.catalogueItemId === tableId);
    expect(table).toBeDefined();
    if (table === undefined) throw new Error("Expected table group to include a table");

    const groupIds = getGroupMemberIds(table.id, initialItems);
    expect(groupIds.size).toBe(11);

    let labelIndex = 1;
    for (const id of groupIds) {
      usePlacementStore.getState().setItemLabel(id, id === table.id ? "Presidents" : `Seat ${String(labelIndex)}`);
      if (id !== table.id) labelIndex += 1;
    }

    const labelledItems = usePlacementStore.getState().placedItems;
    const before = new Map<string, { readonly x: number; readonly z: number; readonly label: string }>();
    for (const item of labelledItems) {
      if (groupIds.has(item.id)) {
        before.set(item.id, { x: item.x, z: item.z, label: item.label ?? "" });
      }
    }

    const primaryBefore = labelledItems.find((item) => item.id === table.id);
    expect(primaryBefore).toBeDefined();
    if (primaryBefore === undefined) throw new Error("Expected labelled table to still exist");

    usePlacementStore.getState().moveItem(
      table.id,
      primaryBefore.x + GRID_SPACING_RENDER * 2,
      primaryBefore.z + GRID_SPACING_RENDER,
    );
    const primaryAfterSnap = usePlacementStore.getState().placedItems.find((item) => item.id === table.id);
    expect(primaryAfterSnap).toBeDefined();
    if (primaryAfterSnap === undefined) throw new Error("Expected moved table to still exist");

    const effectiveDx = primaryAfterSnap.x - primaryBefore.x;
    const effectiveDz = primaryAfterSnap.z - primaryBefore.z;
    const otherIds = new Set<string>();
    for (const id of groupIds) {
      if (id !== table.id) otherIds.add(id);
    }
    usePlacementStore.getState().moveItemsByDelta(otherIds, effectiveDx, effectiveDz);

    const movedItems = usePlacementStore.getState().placedItems;
    for (const id of groupIds) {
      const itemBefore = before.get(id);
      const itemAfter = movedItems.find((item) => item.id === id);
      expect(itemBefore).toBeDefined();
      expect(itemAfter).toBeDefined();
      if (itemBefore === undefined || itemAfter === undefined) {
        throw new Error("Expected every original table-group member after move");
      }
      expect(itemAfter.x).toBeCloseTo(itemBefore.x + effectiveDx);
      expect(itemAfter.z).toBeCloseTo(itemBefore.z + effectiveDz);
      expect(itemAfter.label).toBe(itemBefore.label);
    }
  });

  it("never strips a lone table ring of its chairs on ungroup, whichever member is selected (QoL B-03)", () => {
    const store = usePlacementStore.getState();
    store.placeTableGroup(tableId, 0, 0, 0, 6);
    const initialItems = usePlacementStore.getState().placedItems;
    const firstChair = initialItems.find((item) => item.catalogueItemId === automaticChairId);
    expect(firstChair).toBeDefined();
    if (firstChair === undefined) throw new Error("Expected table group to include chairs");

    const groupIds = getGroupMemberIds(firstChair.id, initialItems);
    expect(groupIds.size).toBe(7);

    usePlacementStore.getState().ungroupItems(new Set([firstChair.id]));

    expect(usePlacementStore.getState().placedItems).toBe(initialItems);
  });

  it("ungroups a lectern from the table grouped with it, the table keeping its chairs (QoL B-03)", () => {
    const lectern = getCatalogueItemBySlug("lectern");
    if (lectern === undefined) throw new Error("Expected a lectern");
    const store = usePlacementStore.getState();
    store.placeTableGroup(tableId, 0, 0, 0, 6);
    store.placeItem(lectern.id, GRID_SPACING_RENDER * 6, GRID_SPACING_RENDER * 6);
    const table = usePlacementStore.getState().placedItems.find((item) => item.catalogueItemId === tableId);
    const stand = usePlacementStore.getState().placedItems.find((item) => item.catalogueItemId === lectern.id);
    if (table === undefined || stand === undefined) throw new Error("Expected a table and a lectern");
    usePlacementStore.getState().groupItems(new Set([table.id, stand.id]));
    const grouped = usePlacementStore.getState().placedItems.find((item) => item.id === table.id)?.groupId ?? null;
    expect(usePlacementStore.getState().placedItems.find((item) => item.id === stand.id)?.groupId).toBe(grouped);

    usePlacementStore.getState().ungroupItems(new Set([table.id]));

    const after = usePlacementStore.getState().placedItems;
    expect(after.find((item) => item.id === stand.id)?.groupId).toBeNull();
    expect(after.filter((item) => item.groupId === grouped)).toHaveLength(7);
  });

  it("never joins two tables in one group (QoL B-03)", () => {
    const store = usePlacementStore.getState();
    store.placeTableGroup(tableId, 0, 0, 0, 4);
    store.placeTableGroup(tableId, GRID_SPACING_RENDER * 8, 0, 0, 4);
    const before = usePlacementStore.getState().placedItems;
    const tables = before.filter((item) => item.catalogueItemId === tableId);
    usePlacementStore.getState().groupItems(new Set(tables.map((item) => item.id)));
    expect(usePlacementStore.getState().placedItems).toBe(before);
  });

  it("regroups an existing table ring without leaving chairs behind", () => {
    const store = usePlacementStore.getState();
    store.placeTableGroup(tableId, 0, 0, 0, 4);
    store.placeItem(chairId, GRID_SPACING_RENDER * 6, GRID_SPACING_RENDER * 6);
    const initialItems = usePlacementStore.getState().placedItems;
    const table = initialItems.find((item) => item.catalogueItemId === tableId);
    const standaloneChair = initialItems.find((item) => item.groupId === null && item.catalogueItemId === chairId);
    expect(table).toBeDefined();
    expect(standaloneChair).toBeDefined();
    if (table === undefined || standaloneChair === undefined) {
      throw new Error("Expected table group and standalone chair");
    }

    const originalGroupIds = getGroupMemberIds(table.id, initialItems);
    usePlacementStore.getState().groupItems(new Set([table.id, standaloneChair.id]));

    const after = usePlacementStore.getState().placedItems;
    const regroupedTable = after.find((item) => item.id === table.id);
    expect(regroupedTable?.groupId).not.toBeNull();
    const newGroupId = regroupedTable?.groupId ?? null;
    expect(newGroupId).not.toBeNull();

    for (const id of originalGroupIds) {
      const item = after.find((candidate) => candidate.id === id);
      expect(item?.groupId).toBe(newGroupId);
    }
    const regroupedStandalone = after.find((item) => item.id === standaloneChair.id);
    expect(regroupedStandalone?.groupId).toBe(newGroupId);
  });
});

// ---------------------------------------------------------------------------
// Auto-arrange a banquet
// ---------------------------------------------------------------------------

describe("autoArrangeBanquet", () => {
  beforeEach(() => {
    // A deterministic 20 m × 10 m room (render units = metres × 2).
    useRoomDimensionsStore.setState({ dimensions: { width: 40, length: 20, height: 7 } });
  });

  it("fills the room with table groups for a target guest count", () => {
    usePlacementStore.getState().autoArrangeBanquet(tableId, 40, 8); // 40 / 8 = 5 tables
    const items = usePlacementStore.getState().placedItems;
    const tables = items.filter((i) => i.catalogueItemId === tableId);
    const chairs = items.filter((i) => i.catalogueItemId === automaticChairId);
    expect(tables).toHaveLength(5);
    expect(chairs).toHaveLength(40);
    // Each table sits in its own group.
    expect(new Set(tables.map((t) => t.groupId)).size).toBe(5);
  });

  it("replaces the existing layout", () => {
    usePlacementStore.getState().placeItem(platformId, 0, 0);
    expect(usePlacementStore.getState().placedItems).toHaveLength(1);

    usePlacementStore.getState().autoArrangeBanquet(tableId, 16, 8); // 2 tables
    const after = usePlacementStore.getState().placedItems;
    expect(after.some((i) => i.catalogueItemId === platformId)).toBe(false);
    expect(after.filter((i) => i.catalogueItemId === tableId)).toHaveLength(2);
  });

  it("replaces physical furniture while retaining an invisible legacy applicator row", () => {
    const leaked = {
      ...createPlacedItem(tableDressingApplicatorIds[0], 3, -4),
      id: "legacy-applicator",
      y: 0.25,
    };
    usePlacementStore.setState({ placedItems: [leaked] });

    usePlacementStore.getState().autoArrangeBanquet(tableId, 16, 8);
    expect(usePlacementStore.getState().placedItems.find((item) => item.id === leaked.id))
      .toEqual(leaked);

    usePlacementStore.getState().autoArrangeTheatre(chairId, 16);
    expect(usePlacementStore.getState().placedItems.find((item) => item.id === leaked.id))
      .toEqual(leaked);
  });

  it("retains an applicator accidentally sharing a table group during rearrangement", () => {
    usePlacementStore.getState().placeTableGroup(tableId, 0, 0, 0, 4);
    const table = usePlacementStore.getState().placedItems.find(
      (item) => item.catalogueItemId === tableId,
    );
    expect(table?.groupId).not.toBeNull();
    if (table?.groupId === null || table?.groupId === undefined) return;
    const leaked = {
      ...createPlacedItem(tableDressingApplicatorIds[0], 7, -6),
      id: "legacy-group-applicator",
      y: 0.35,
      groupId: table.groupId,
    };
    usePlacementStore.setState({
      placedItems: [...usePlacementStore.getState().placedItems, leaked],
    });

    usePlacementStore.getState().rearrangeGroup(table.id, 6);

    expect(usePlacementStore.getState().placedItems.find((item) => item.id === leaked.id))
      .toEqual(leaked);
  });

  it("ignores a non-table catalogue id", () => {
    usePlacementStore.getState().autoArrangeBanquet(chairId, 40, 8);
    expect(usePlacementStore.getState().placedItems).toHaveLength(0);
  });

  it("does not use a standing poseur for a seated banquet auto-layout", () => {
    usePlacementStore.getState().autoArrangeBanquet(poseurId, 40, 8);
    expect(usePlacementStore.getState().placedItems).toHaveLength(0);
  });

  it("does nothing in a room too small for any table", () => {
    useRoomDimensionsStore.setState({ dimensions: { width: 2, length: 2, height: 7 } });
    usePlacementStore.getState().autoArrangeBanquet(tableId, 40, 8);
    expect(usePlacementStore.getState().placedItems).toHaveLength(0);
  });
});

describe("clearTableSetting", () => {
  it("removes the tableware from a dressed dining table", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    const id = usePlacementStore.getState().placedItems[0]?.id ?? "";
    usePlacementStore.getState().applyTableSetting(new Set([id]), "dinner");
    expect(usePlacementStore.getState().placedItems[0]?.tableSetting).toBe("dinner");

    usePlacementStore.getState().clearTableSetting(id);

    expect(usePlacementStore.getState().placedItems[0]?.tableSetting).toBeNull();
  });

  it("is an identity no-op when the table has no setting", () => {
    usePlacementStore.getState().placeItem(tableId, 0, 0);
    const before = usePlacementStore.getState().placedItems;
    const id = before[0]?.id ?? "";

    usePlacementStore.getState().clearTableSetting(id);

    expect(usePlacementStore.getState().placedItems).toBe(before);
  });
});

// ---------------------------------------------------------------------------
// The planner's first ten seconds (redteam fix-first 15)
// ---------------------------------------------------------------------------

const capped = getCatalogueItemBySlug("platform-narrow");
const whiteRoundId = getCatalogueItemBySlug("round-table-6ft-white")?.id ?? "missing-white-round";

function listenForPlaced(): { readonly calls: (readonly string[])[]; readonly stop: () => void } {
  const calls: (readonly string[])[] = [];
  const stop = subscribeFurniturePlaced((ids) => { calls.push(ids); });
  return { calls, stop };
}

describe("an item at the venue's cap says why nothing was placed", () => {
  beforeEach(() => { usePlacementNoticeStore.getState().dismiss(); });
  afterEach(() => { usePlacementNoticeStore.getState().dismiss(); });

  it("places the one the venue has, then says it is already placed", () => {
    if (capped === undefined || capped.maxCount === null) throw new Error("the narrow platform has a cap");
    usePlacementStore.getState().placeItem(capped.id, 0, 0);
    expect(usePlacementStore.getState().placedItems).toHaveLength(1);
    expect(usePlacementNoticeStore.getState().notice).toBeNull();

    const before = usePlacementStore.getState().placedItems;
    usePlacementStore.getState().placeItem(capped.id, 4, 4);
    expect(usePlacementStore.getState().placedItems).toBe(before);
    expect(usePlacementNoticeStore.getState().notice?.text)
      .toBe("The venue has one of these, and it is already placed; move it to use it elsewhere.");
  });

  it("refuses a table group at the cap with the same line", () => {
    if (capped === undefined) throw new Error("no capped item");
    usePlacementStore.getState().placeItem(capped.id, 0, 0);
    usePlacementStore.getState().placeTableGroup(capped.id, 4, 4, 0, 8);
    expect(usePlacementStore.getState().placedItems).toHaveLength(1);
    expect(usePlacementNoticeStore.getState().notice?.text).toBe(capReachedLine(1));
  });

  it("gives the ghost the same plain reason", () => {
    if (capped === undefined) throw new Error("no capped item");
    usePlacementStore.getState().placeItem(capped.id, 0, 0);
    usePlacementStore.getState().updateGhost(4, 4, capped.id);
    expect(usePlacementStore.getState().ghostValid).toBe(false);
    expect(usePlacementStore.getState().ghostInvalidReason).toBe(capReachedLine(1));
  });
});

// The Grand Hall's old hand-drawn 21 × 10.5 m: the counts below are worked for
// it. The planner now opens the hall at its scanned 21.135 × 10.59 m.
describe("auto-fill counts in a 21 × 10.5 m hall", () => {
  beforeEach(() => {
    useRoomDimensionsStore.setState({ dimensions: { width: 21, length: 10.5, height: 7 } });
  });

  it("places 14 rounds of ten for 220 guests, not 8 of eight, and returns what the room takes", () => {
    const heard = listenForPlaced();
    const plan = usePlacementStore.getState().autoArrangeBanquet(whiteRoundId, 220, 10);
    heard.stop();
    const counts = seatingCountsFromPlacedItems(usePlacementStore.getState().placedItems);
    expect(counts.roundTables).toBe(14);
    expect(counts.chairs).toBe(140);
    expect(plan).toMatchObject({ tableCount: 14, chairs: 140, roomForSeats: 140, meetsTarget: false });
    expect(heard.calls).toHaveLength(1);
    expect(heard.calls[0]).toHaveLength(154);
  });

  it("places exactly the whole tables 100 guests need", () => {
    const plan = usePlacementStore.getState().autoArrangeBanquet(whiteRoundId, 100, 10);
    expect(seatingCountsFromPlacedItems(usePlacementStore.getState().placedItems)).toEqual({ roundTables: 10, banquetTables: 0, chairs: 100 });
    expect(plan?.meetsTarget).toBe(true);
  });

  it("returns the theatre rows it placed", () => {
    const heard = listenForPlaced();
    const plan = usePlacementStore.getState().autoArrangeTheatre(automaticChairId, 220);
    heard.stop();
    expect(plan).toMatchObject({ chairs: 224, rows: 16, meetsTarget: true });
    expect(usePlacementStore.getState().placedItems).toHaveLength(224);
    expect(heard.calls).toHaveLength(1);
  });

  it("places nothing and returns null while a timeline preview holds the layout", () => {
    setLayoutTimelineMutationLock(true);
    try {
      expect(usePlacementStore.getState().autoArrangeBanquet(whiteRoundId, 80, 10)).toBeNull();
      expect(usePlacementStore.getState().autoArrangeTheatre(automaticChairId, 80)).toBeNull();
      expect(usePlacementStore.getState().placedItems).toHaveLength(0);
    } finally {
      setLayoutTimelineMutationLock(false);
    }
  });
});

describe("fillSeatShortfall", () => {
  beforeEach(() => {
    useRoomDimensionsStore.setState({ dimensions: { width: 21, length: 10.5, height: 7 } });
  });

  const eightRoundsOfEight = (): void => {
    const positions = [-6.435, -2.145, 2.145, 6.435].flatMap((x) => [[x, -2.145], [x, 2.145]] as const);
    usePlacementStore.setState({ placedItems: positions.flatMap(([x, z]) => [...createTableGroup(whiteRoundId, x, z, 0, 8)]) });
  };

  it("adds the 16 chairs 80 guests need at the tables, in one write, announced once", () => {
    eightRoundsOfEight();
    let writes = 0;
    const unsubscribe = usePlacementStore.subscribe((state, previous) => {
      if (state.placedItems !== previous.placedItems) writes += 1;
    });
    const heard = listenForPlaced();
    const fix = usePlacementStore.getState().fillSeatShortfall(80);
    heard.stop();
    unsubscribe();

    expect(fix?.offer).toMatchObject({ kind: "chairs", chairs: 16, tables: 8 });
    expect(seatingCountsFromPlacedItems(usePlacementStore.getState().placedItems).chairs).toBe(80);
    expect(writes).toBe(1);
    expect(heard.calls).toEqual([fix?.addedIds]);
  });

  it("adds tables for the rest once the tables are full", () => {
    usePlacementStore.setState({ placedItems: [...createTableGroup(whiteRoundId, 0, 0, 0, 10)] });
    const fix = usePlacementStore.getState().fillSeatShortfall(26);
    expect(fix?.offer).toMatchObject({ kind: "tables", tables: 2, chairs: 16 });
    const counts = seatingCountsFromPlacedItems(usePlacementStore.getState().placedItems);
    expect(counts).toEqual({ roundTables: 3, banquetTables: 0, chairs: 26 });
  });

  it("changes nothing when every guest is seated or nothing fits", () => {
    eightRoundsOfEight();
    const before = usePlacementStore.getState().placedItems;
    expect(usePlacementStore.getState().fillSeatShortfall(64)).toBeNull();
    expect(usePlacementStore.getState().fillSeatShortfall(0)).toBeNull();
    expect(usePlacementStore.getState().placedItems).toBe(before);
  });

  it("changes nothing while a timeline preview holds the layout", () => {
    eightRoundsOfEight();
    const before = usePlacementStore.getState().placedItems;
    setLayoutTimelineMutationLock(true);
    try {
      expect(usePlacementStore.getState().fillSeatShortfall(80)).toBeNull();
    } finally {
      setLayoutTimelineMutationLock(false);
    }
    expect(usePlacementStore.getState().placedItems).toBe(before);
  });
});
