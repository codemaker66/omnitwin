import { toRealWorld, toRenderSpace } from "../../constants/scale.js";
import type { EditorObject } from "../../stores/editor-store.js";
import { getCatalogueItem } from "../catalogue.js";
import type { DoorClearSpace } from "../door-clear-spaces.js";
import { isDiningTableItem } from "../furniture-semantics.js";
import { obstacleAt, refusalChip, type GhostWorld } from "../ghost-truth.js";
import { heldNoteObjectsName, heldNoteObjectsNamed, noteStillSavingLine, nothingRemovedLine } from "../guest-plan-notes.js";
import { doorsBlockedByAny } from "../keep-doors-clear.js";
import { footprintBounds, standing } from "../placement-edit.js";
import { isTableDressingApplicator } from "../table-dressing.js";

export interface ChangeoverSet {
  readonly table: EditorObject | null;
  readonly number: number | null;
  readonly title: string;
  readonly chairs: readonly EditorObject[];
}

/** Seat one starts at twelve, or immediately to its left for an even ring. */
function clock(table: EditorObject, chair: EditorObject, count: number): number {
  const angle = Math.atan2(chair.positionX - table.positionX, table.positionZ - chair.positionZ);
  const origin = (count % 2 === 0 ? 2 : 1) * Math.PI / count;
  return (angle + origin + 2 * Math.PI - 1e-8) % (2 * Math.PI);
}

/** Follow guest-list/plan-tables for dining numbers and nearest-in-group ties.
 * A loose chair remains an individually selectable piece. Never invent seats. */
export function changeoverSets(objects: readonly EditorObject[]): readonly ChangeoverSet[] {
  const tables: EditorObject[] = [];
  const others: EditorObject[] = [];
  const chairs: EditorObject[] = [];
  const groups = new Map<string, EditorObject[]>();
  for (const object of objects) {
    const item = getCatalogueItem(object.assetDefinitionId);
    if (item === undefined || isTableDressingApplicator(item.id)) continue;
    if (item.category === "chair") chairs.push(object);
    if (item.category !== "table") continue;
    const dining = isDiningTableItem(item);
    (dining ? tables : others).push(object);
    if (object.groupId !== null && object.groupId.length > 0 && dining) {
      const group = groups.get(object.groupId) ?? [];
      group.push(object);
      groups.set(object.groupId, group);
    }
  }
  const byTable = new Map<string, EditorObject[]>();
  const loose: EditorObject[] = [];
  for (const chair of chairs) {
    let nearest: EditorObject | undefined;
    let distance = Infinity;
    for (const table of groups.get(chair.groupId ?? "") ?? []) {
      const d = Math.hypot(chair.positionX - table.positionX, chair.positionZ - table.positionZ);
      if (d < distance) { distance = d; nearest = table; }
    }
    if (nearest === undefined) { loose.push(chair); continue; }
    const list = byTable.get(nearest.id) ?? [];
    list.push(chair);
    byTable.set(nearest.id, list);
  }
  const sets: ChangeoverSet[] = [...tables, ...others].map((table, i) => {
    const number = i < tables.length ? i + 1 : null;
    const title = number === null
      ? `${getCatalogueItem(table.assetDefinitionId)?.name ?? "Table"} ${String(i + 1 - tables.length)}`
      : `Table ${String(number).padStart(2, "0")}`;
    const seats = byTable.get(table.id) ?? [];
    seats.sort((a, b) => clock(table, a, seats.length) - clock(table, b, seats.length));
    return { table, number, title, chairs: seats };
  });
  if (loose.length > 0) sets.push({ table: null, number: null, title: "Loose chairs", chairs: loose });
  return sets;
}

export function setIds(set: ChangeoverSet): readonly string[] {
  const chairs = set.chairs.map((chair) => chair.id);
  return set.table === null ? chairs : [set.table.id, ...chairs];
}

export function togglePieces(current: ReadonlySet<string>, ids: readonly string[]): ReadonlySet<string> {
  const next = new Set(current);
  const remove = ids.every((id) => current.has(id));
  for (const id of ids) {
    if (remove) next.delete(id);
    else next.add(id);
  }
  return next;
}

export function selectedAt(sets: readonly ChangeoverSet[], id: string | null): ReadonlySet<string> {
  if (id === null) return new Set();
  for (const set of sets) {
    if (set.table?.id === id) return new Set(setIds(set));
    if (set.chairs.some((chair) => chair.id === id)) return new Set([id]);
  }
  return new Set();
}

export function selectionLines(sets: readonly ChangeoverSet[], ids: ReadonlySet<string>): readonly string[] {
  const lines: string[] = [];
  for (const set of sets) {
    const table = set.table !== null && ids.has(set.table.id);
    const seats = set.chairs.flatMap((chair, i) => ids.has(chair.id) ? [String(i + 1)] : []);
    if (!table && seats.length === 0) continue;
    const count = seats.length;
    const noun = count === 1 ? "chair" : "chairs";
    const where = set.table === null ? "" : `${set.title} · `;
    if (table && count === 0) lines.push(`${set.title} only`);
    else if (table && count === set.chairs.length) lines.push(`${set.title} and ${String(count)} ${noun}`);
    else lines.push(`${where}${table ? "table and " : ""}${set.table === null ? "loose " : ""}${noun} ${seats.join(", ")}`);
  }
  return lines;
}

export type ChangeAction = { readonly kind: "clear" } | { readonly kind: "move"; readonly dxM: number; readonly dzM: number };
export interface ChangePreview {
  readonly after: readonly EditorObject[];
  readonly problem: string | null;
  readonly detached: number;
}

/** The centre of the chosen footprint, so tapping the floor works for many pieces. */
export function targetOffset(ids: ReadonlySet<string>, world: GhostWorld, x: number, z: number): ChangeAction {
  const bounds = footprintBounds(world.placedItems.filter((p) => ids.has(p.id)));
  const offset = (delta: number): number => Math.round(toRealWorld(delta) * 100) / 100;
  return {
    kind: "move",
    dxM: bounds === null ? 0 : offset(x - (bounds.minX + bounds.maxX) / 2),
    dzM: bounds === null ? 0 : offset(z - (bounds.minZ + bounds.maxZ) / 2),
  };
}

/** A changeover deliberately moves *only* the checked pieces. No automatic
 * push or whole-group expansion. A chair left apart from its original table
 * comes free, so the next table drag cannot retrieve it from across the room. */
export function previewChangeover(
  objects: readonly EditorObject[], ids: ReadonlySet<string>, action: ChangeAction,
  world: GhostWorld, doors: readonly DoorClearSpace[], held: ReadonlySet<string>,
  carried: ReadonlySet<string> = new Set(),
): ChangePreview {
  const refuse = (problem: string): ChangePreview => ({ after: objects, problem, detached: 0 });
  if (ids.size === 0) return refuse("Choose a table or chair on the plan or in the list.");
  const sets = changeoverSets(objects);
  const allowed = new Set(sets.flatMap(setIds));
  if ([...ids].some((id) => !allowed.has(id) || !world.byId.has(id))) {
    return refuse("The layout changed. Choose the pieces again.");
  }
  const selected = world.placedItems.filter((piece) => ids.has(piece.id));
  if (action.kind === "clear") {
    const groups = new Set(selected.map((piece) => piece.groupId));
    const protectedPieces = objects.filter((piece) => held.has(piece.id)
      && (ids.has(piece.id) || (piece.groupId !== null && groups.has(piece.groupId))));
    if (protectedPieces.length > 0) {
      const hidden = protectedPieces.filter((piece) => !carried.has(piece.id));
      return refuse(hidden.length > 0
        ? nothingRemovedLine(heldNoteObjectsName(hidden, objects))
        : noteStillSavingLine(heldNoteObjectsNamed(protectedPieces, objects)));
    }
  }
  if (action.kind === "move" && (!Number.isFinite(action.dxM) || !Number.isFinite(action.dzM))) {
    return refuse("Enter both distances in metres.");
  }
  if (action.kind === "move" && action.dxM === 0 && action.dzM === 0) {
    return refuse("Choose a destination on the plan or enter a distance.");
  }

  const moved = action.kind === "clear" ? [] : standing(selected.map((piece) => ({
    ...piece, x: piece.x + toRenderSpace(action.dxM), z: piece.z + toRenderSpace(action.dzM),
  })), world);
  const obstacle = obstacleAt(moved, world, ids);
  const door = doorsBlockedByAny(moved, doors)[0];
  const problem = obstacle !== null ? refusalChip(obstacle)
    : door === undefined ? null : `Leave room at ${door.name}. Choose a different spot.`;

  const free = new Set<string>();
  for (const set of sets) {
    if (set.table === null) continue;
    for (const chair of set.chairs) {
      const chosen = ids.has(chair.id);
      if (chosen !== ids.has(set.table.id) && !(chosen && action.kind === "clear")) free.add(chair.id);
    }
  }
  // Separate the two halves of a shared group. Reuse its old id for the
  // part staying put. Group ids are local opaque strings, scoped to a plan.
  const childIds = new Map<string, string>();
  if (action.kind === "move") {
    const occupied = new Set(objects.map((piece) => piece.groupId));
    const staying = new Set(objects.filter((piece) => !ids.has(piece.id) && !free.has(piece.id)).map((piece) => piece.groupId));
    for (const piece of selected) {
      const group = piece.groupId;
      if (group === null || !staying.has(group) || childIds.has(group) || free.has(piece.id)) continue;
      let key = `split-${piece.id}`;
      while (occupied.has(key)) key += "-";
      occupied.add(key);
      childIds.set(group, key);
    }
  }
  const positions = new Map(moved.map((piece) => [piece.id, piece]));
  const after: EditorObject[] = [];
  for (const object of objects) {
    if (action.kind === "clear" && ids.has(object.id)) continue;
    const position = positions.get(object.id);
    const next = position === undefined ? object : {
      ...object, positionX: position.x, positionY: position.y, positionZ: position.z,
      groupId: object.groupId === null ? null : childIds.get(object.groupId) ?? object.groupId,
    };
    after.push(free.has(object.id) ? { ...next, groupId: null } : next);
  }
  return { after, detached: free.size, problem };
}
