import { afterEach, describe, expect, it } from "vitest";
import { getCatalogueItemBySlug } from "../../catalogue.js";
import { createGhostWorld } from "../../ghost-truth.js";
import { plannerRoomOf } from "../../room-floor.js";
import { editorToPlacedItem } from "../../../components/editor/EditorBridge.js";
import type { EditorObject } from "../../../stores/editor-store.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import {
  changeoverSets, previewChangeover, selectedAt, selectionLines, setIds, targetOffset, togglePieces,
} from "../changeover.js";

function item(id: string, x: number, z: number, groupId: string | null = "dinner", slug = "banquet-chair"): EditorObject {
  const asset = getCatalogueItemBySlug(slug);
  if (asset === undefined) throw new Error("Missing fixture " + slug);
  return {
    id, assetDefinitionId: asset.id, groupId, positionX: x, positionY: 0, positionZ: z,
    rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0,
    clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, notes: "",
  };
}

const table = item("table", 0, 0, "dinner", "round-table-6ft");
const west = item("west", -1.4, 0);
const east = item("east", 1.4, 0);
const pieces = [table, west, east];
const room = { width: 20, length: 10, height: 7 };
function world(objects: readonly EditorObject[] = pieces) {
  return createGhostWorld(objects.map(editorToPlacedItem), room);
}

afterEach(() => { useEditorStore.getState().reset(); });

describe("Changeover choices", () => {
  it("numbers only real chairs in clockwise order and selects the whole set or a single seat", () => {
    const sets = changeoverSets([table, item("SE", 1, 1), item("NE", 1, -1), item("NW", -1, -1), item("SW", -1, 1)]);
    expect(sets[0]?.title).toBe("Table 01");
    expect(sets[0]?.chairs.map((c) => c.id)).toEqual(["NW", "NE", "SE", "SW"]);
    const all = selectedAt(sets, "table");
    expect(all.size).toBe(5);
    expect(selectedAt(sets, "SE")).toEqual(new Set(["SE"]));
    expect(togglePieces(all, ["NE"])).toEqual(new Set(["table", "NW", "SE", "SW"]));
    expect(selectionLines(sets, new Set(["NE", "SW"]))).toEqual(["Table 01 · chairs 2, 4"]);
    expect(selectionLines(sets, all)).toEqual(["Table 01 and 4 chairs"]);
  });

  it("uses the nearer table inside a group, the first for a tie, and preserves loose chairs", () => {
    const objects = [table, { ...table, id: "next", positionX: 6 }, item("tie", 3, 0),
      item("near", 4.5, 0), item("loose", 6, 2, null), item("empty", 5, 2, "")];
    const sets = changeoverSets(objects);
    expect(sets.map(setIds)).toEqual([["table", "tie"], ["next", "near"], ["loose", "empty"]]);
    expect(changeoverSets([table])[0]?.chairs).toEqual([]);
    const moved = previewChangeover(objects, new Set(["table", "tie"]), { kind: "move", dxM: 0, dzM: -2 }, world(objects), [], new Set());
    expect(moved.problem).toBeNull();
    expect(moved.after[0]?.groupId).toBe(moved.after[2]?.groupId);
    expect(moved.after[0]?.groupId).not.toBe(moved.after[1]?.groupId);
    expect(moved.after[1]).toBe(objects[1]);
  });

  it("clears just the checked chairs and detaches any left behind without a table", () => {
    const clear = { kind: "clear" } as const;
    const chairs = previewChangeover(pieces, new Set(["east"]), clear, world(), [], new Set());
    expect(chairs.after).toEqual([table, west]);
    expect(chairs.detached).toBe(0);
    const missing = previewChangeover(pieces, new Set(["table", "west"]), clear, world(), [], new Set());
    expect(missing.after).toEqual([{ ...east, groupId: null }]);
    expect(missing.detached).toBe(1);
    expect(pieces).toEqual([table, west, east]);
  });

  it("blocks removal of an entire protected group, a stale id, or a non-furniture selection", () => {
    const clear = { kind: "clear" } as const;
    const protectedResult = previewChangeover(pieces, new Set(["east"]), clear, world(), [], new Set(["west"]));
    expect(protectedResult.problem).toMatch(/note/u);
    expect(protectedResult.after).toBe(pieces);
    const all = [...pieces, item("divider", 4, 3, null, "room-divider")];
    for (const id of ["divider", "not-in-plan"]) {
      expect(previewChangeover(all, new Set([id]), clear, world(all), [], new Set()).after).toBe(all);
    }
  });

  it("relocates a single chair to an exact destination without taking notes or other chairs", () => {
    const ids = new Set(["east"]);
    const shift = targetOffset(ids, world(), 3.4, 0.5);
    expect(shift).toEqual({ kind: "move", dxM: 2, dzM: 0.5 });
    const result = previewChangeover(pieces, ids, shift, world(), [], new Set());
    expect(result.problem).toBeNull();
    expect(result.after).toEqual([table, west, { ...east, groupId: null, positionX: 3.4, positionZ: 0.5 }]);
    expect(result.after[0]).toBe(table);
    expect(result.after[1]).toBe(west);
  });

  it("refuses overlaps, walls, recorded door spaces and invalid values before editing", () => {
    const ids = new Set(["east"]);
    const move = (dxM: number) => ({ kind: "move" as const, dxM, dzM: 0 });
    for (const dx of [-1.4, 15, 0, NaN, Infinity]) {
      expect(previewChangeover(pieces, ids, move(dx), world(), [], new Set()).problem).not.toBeNull();
    }
    const door = { id: "door", name: "the main door", rect: { minX: 3, minZ: -1, maxX: 5, maxZ: 1 }, inward: [0, -1] as const };
    expect(previewChangeover(pieces, ids, move(2), world(), [door], new Set()).problem).toMatch(/main door/u);
    const shaped = plannerRoomOf([[-5, -4], [5, -4], [5, -1], [2, -1], [2, 4], [-5, 4]], 5);
    const cut = createGhostWorld(pieces.map(editorToPlacedItem), shaped);
    expect(previewChangeover(pieces, ids, move(2), cut, [], new Set()).problem).toMatch(/wall/u);
  });
});
