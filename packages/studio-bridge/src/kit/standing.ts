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

function pieceOf(stored: Fields, base: Piece | null): Piece {
  const { id, positionX, positionZ, rotationY, assetDefinitionId, groupId, notes } = stored;
  return {
    id: String(id), base: base?.id ?? null, positionX: number(positionX), positionZ: number(positionZ), rotationY: number(rotationY),
    // A stack member has no group of its own: it is at the table that its base is at.
    kind: assetDefinitionId, group: base === null ? groupId ?? null : base.group, noted: typeof notes === "string" && notes !== "",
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
    pieces: stacks.flatMap(({ stored, above }) => {
      const base = pieceOf(stored, null);
      return [base, ...above.map((member) => pieceOf(member, base))];
    }),
    stacks: stacks.filter(({ above }) => above.length > 0).map(({ above }) => above.length + 1).sort((a, b) => b - a),
    marked: stacks.flatMap(({ stored, above }) => [stored, ...above]).filter((stored) => Object.hasOwn(stored, "noteHeld")).length,
    current: rows("current"), prior: rows("prior"),
  };
}

/** Each chair with each dining table of its group, every chair of a stack counted. */
function ties({ pieces }: Room): readonly (readonly [string, string])[] {
  const isTable = ({ kind }: Piece): boolean => typeof kind === "string" && DINING_TABLE_ASSET_IDS.has(kind);
  const grouped = pieces.filter(({ group }) => group !== null);
  const tables = grouped.filter((piece) => isTable(piece) && piece.base === null);
  return grouped.filter((piece) => !isTable(piece)).flatMap((piece) => tables.filter((table) => table.group === piece.group).map((table) => [piece.id, table.id] as const));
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
