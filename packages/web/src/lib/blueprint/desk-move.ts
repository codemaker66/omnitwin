import type { EditorObject } from "../../stores/editor-store.js";
import { toRenderSpace } from "../../constants/scale.js";
import { footprintBounds, standing } from "../placement-edit.js";
import { obstacleAt, refusalChip, type GhostWorld } from "../ghost-truth.js";
import type { Point, RoomDimensions } from "./types.js";
import { editorPositionToBlueprintPoint } from "./adapt.js";

export function groupFor(objects: readonly EditorObject[], id: string): ReadonlySet<string> {
  const group = objects.find(o => o.id === id)?.groupId;
  return new Set(objects.filter(o => o.id === id || (group !== undefined && group !== null && group.length > 0 && o.groupId === group)).map(o => o.id));
}

export function groupEdges(ids: ReadonlySet<string>, world: GhostWorld, room: RoomDimensions) {
  const b = footprintBounds(world.placedItems.filter(item => ids.has(item.id)));
  if (!b) return null;
  const from = editorPositionToBlueprintPoint(b.minX, b.minZ, room);
  const to = editorPositionToBlueprintPoint(b.maxX, b.maxZ, room);
  return { from, to, right: room.widthM - to.x, bottom: room.lengthM - to.y };
}

// Calculate the entire rigid translation from the drag's starting document.
// A preview never touches the history, autosave loop or collaboration stream.
export function desktopMove(objects: readonly EditorObject[], ids: ReadonlySet<string>, delta: Point, world: GhostWorld) {
  if (!Number.isFinite(delta.x) || !Number.isFinite(delta.y) || ids.size === 0)
    return { problem: "Choose a position inside the room.", after: objects };
  const moving = world.placedItems.filter(p => ids.has(p.id));
  if (moving.length !== ids.size) return { problem: "Select the furniture again.", after: objects };
  const moved = standing(moving.map(p => ({
    ...p, x: p.x + toRenderSpace(delta.x), z: p.z + toRenderSpace(delta.y),
  })), world);
  const hit = obstacleAt(moved, world, ids);
  if (hit) return { problem: refusalChip(hit), after: objects };
  const next = new Map(moved.map(p => [p.id, p]));
  const after = objects.map(o => {
    const p = next.get(o.id);
    return p === undefined ? o : { ...o, positionX: p.x, positionY: p.y, positionZ: p.z };
  });
  return { problem: null, after };
}

export function gapMovement(current: number, input: string): number | null {
  const value = input.trim().replace(",", ".");
  if (!/^(?:\d+(?:\.\d{0,3})?|\.\d{1,3})$/.test(value)) return null;
  return Number(value) === Number(current.toFixed(3)) ? 0 : current - Number(value);
}
