import { DINING_TABLE_ASSET_IDS } from "@omnitwin/types/plan-projection";
import { isFields, readGroups, readRoom, type Fields } from "../core/records/studio-texts.js";
import type { Notice, Standing } from "./surface.js";

// ---------------------------------------------------------------------------
// What stands in the room and in the groups that move as one, read from the
// two texts, and what one change did to them, in counts.
// ---------------------------------------------------------------------------

interface Piece extends Standing { readonly kind: unknown; readonly group: unknown; readonly noted: boolean }
export interface Room {
  readonly rev: number | null;
  readonly pieces: readonly Piece[];
  /** How many pieces stand in each stack, tallest first. */
  readonly stacks: readonly number[];
  /** Objects with a mark that is the platform's own to set. */
  readonly marked: number;
  readonly current: readonly string[];
  readonly prior: readonly string[];
}

const number = (value: unknown): number => (typeof value === "number" ? value : NaN);

function pieceOf(stored: Fields, base: string | null): Piece {
  const { id, positionX, positionZ, rotationY, assetDefinitionId, groupId, notes } = stored;
  return {
    id: String(id), base, positionX: number(positionX), positionZ: number(positionZ), rotationY: number(rotationY),
    kind: assetDefinitionId, group: groupId ?? null, noted: typeof notes === "string" && notes !== "",
  };
}

export function roomOf(room: string | null, groups: string | null): Room {
  const read = readRoom(room);
  const listed = readGroups(groups);
  const rows = (which: "current" | "prior"): readonly string[] => (listed === null || typeof listed === "string" ? [] : listed[which].map((row) => JSON.stringify(row)));
  const objects = typeof read === "string" ? [] : read.objects.filter(isFields);
  const stacks = objects.map((stored) => ({ stored, above: Array.isArray(stored["stacked"]) ? (stored["stacked"] as readonly unknown[]).filter(isFields) : [] }));
  return {
    rev: typeof read === "string" ? null : read.rev,
    pieces: stacks.flatMap(({ stored, above }) => [pieceOf(stored, null), ...above.map((member) => pieceOf(member, String(stored["id"])))]),
    stacks: stacks.filter(({ above }) => above.length > 0).map(({ above }) => above.length + 1).sort((a, b) => b - a),
    marked: stacks.flatMap(({ stored, above }) => [stored, ...above]).filter((stored) => Object.hasOwn(stored, "noteHeld")).length,
    current: rows("current"), prior: rows("prior"),
  };
}

/** Each chair with each dining table of its group. */
function ties({ pieces }: Room): readonly (readonly [string, string])[] {
  const tables = pieces.filter((piece) => typeof piece.kind === "string" && DINING_TABLE_ASSET_IDS.has(piece.kind) && piece.group !== null);
  return pieces.filter((piece) => piece.group !== null && !tables.includes(piece)).flatMap((piece) => tables.filter((table) => table.group === piece.group).map((table) => [piece.id, table.id] as const));
}

export function whatChanged(before: Room, after: Room): Notice["room"] {
  const groups = new Map(after.pieces.map((piece) => [piece.id, piece.group]));
  const lost = ties(before).filter(([chair, table]) => groups.has(chair) && groups.has(table) && (groups.get(chair) === null || groups.get(chair) !== groups.get(table)));
  const kept = new Set([...after.prior, ...after.current]);
  return {
    rev: after.rev, pieces: after.pieces.length, stacks: after.stacks, marked: after.marked,
    tiesLost: lost.length, priorLost: before.prior.filter((row) => !kept.has(row)).length,
  };
}
