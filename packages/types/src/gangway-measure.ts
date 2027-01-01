import { getCanonicalAssetById, type CanonicalAsset } from "./asset-catalogue.js";
import { gangwayReviewId, type FloorPoint, type GangwayReview, type GangwayReviewItem, type GangwaySide } from "./gangway-review.js";
import { polygonDistance } from "./layout-validator.js";
import { DINING_TABLE_ASSET_IDS, type ProjectedPlanRow } from "./plan-projection.js";
import { turnedCorners } from "./turned-footprint.js";

// ---------------------------------------------------------------------------
// Where a layout narrows a gangway of Trades Hall's Grand Hall, worked out
// from the pieces' rows alone (docs/engineering/studio-bridge.md, section 6).
//
// The older planner works this list out in the page and keeps it with the
// layout (packages/web/src/lib/auto-fill.ts, `gangwayReview`). A plan of the
// new planner is sent by whoever has it open, from a page that may be hours
// old, so its list is worked out here, by the platform, of the rows as they
// go to the venue.
//
// Both must find the same. The hall's figures below are what the older planner
// works out from the survey, its doors and its rule, and
// packages/web/src/lib/__tests__/gangway-measure.equals-planner.test.ts holds
// the two lists equal over many layouts: it goes red when either changes alone.
//
// Nothing here refuses a layout. The venue decides on what is listed.
// ---------------------------------------------------------------------------

/** The hall's floor in the frame of the rows: metres, centred, X along its length and Z across it. */
export const GRAND_HALL_FLOOR = { widthM: 21.135, lengthM: 10.59 } as const;

/** Where the hall keeps a gangway: along two of its walls, as its staff name them, and down its middle from end to end. */
export const GRAND_HALL_GANGWAYS = [
  { along: "xMin", name: "the fireplace wall" },
  { along: "zMax", name: "the door wall" },
  { along: "spine", name: "the middle" },
] as const;
type HallGangway = (typeof GRAND_HALL_GANGWAYS)[number]["along"];

/** What a gangway is measured against, with its source as the venue reads it. */
export const GANGWAY_GUIDANCE = {
  thresholdM: 1.1,
  source: "Scottish Government, Practical fire safety guidance for existing non-residential premises, chapter 7, paragraphs 244 and 250",
} as const;

/**
 * No more than this is measured and listed of one layout. A real one stays well below it: the hall filled with 32 round
 * tables of ten, or with 396 loose chairs in rows, compares fewer than 400 pairs over the middle and lists fewer than
 * 260 places. A plan may hold a thousand pieces, though, and nothing stops somebody from piling half of them on either
 * side of the middle: a quarter of a million pairs, for which everybody else on the platform would wait.
 */
export const GANGWAY_LIMITS = { pairs: 1_000, items: 300 } as const;

/** Catalogue lines that dress a table and stand on no floor. */
const DRESSINGS: ReadonlySet<string> = new Set(["black-table-cloth", "white-table-cloth", "dinner-place-setting"]);

/** Sides of the outline drawn round a round table: its edges touch the disc where it faces each wall. */
const ROUND_SIDES = 32;

/** What is read of a piece's row. */
export type GangwayPiece = Pick<ProjectedPlanRow, "id" | "assetDefinitionId" | "positionX" | "positionZ" | "rotationY" | "scale" | "metadata">;

/** A piece on the floor: what it is, what it belongs to and where its outline runs. */
interface Standing {
  readonly id: string;
  readonly asset: CanonicalAsset;
  /** The table's group, or the piece itself. */
  readonly unit: string;
  readonly isGrouped: boolean;
  readonly label: string | null;
  /** Its corners round it, for polygonDistance: its y is the room's z. */
  readonly outline: readonly { readonly x: number; readonly y: number }[];
  /** The least box of the floor that holds the outline. */
  readonly box: { readonly x: Reach; readonly z: Reach };
}

/** From here to here along one of the room's two ways. */
interface Reach { readonly from: number; readonly to: number }

/** One narrowed stretch as it is gathered: where it is narrowest names it, and every piece that narrows it widens the stretch. */
interface Pinch extends Reach {
  readonly along: HallGangway;
  readonly between: readonly GangwaySide[];
  /** The pieces between which it is narrowest, or the one that is nearest its wall. */
  readonly narrowest: readonly Standing[];
  readonly widthM: number;
  readonly pieceIds: ReadonlySet<string>;
}

const textOf = (row: GangwayPiece, key: string): string | null => {
  const value = row.metadata?.[key];
  return typeof value === "string" && value.trim() !== "" ? value : null;
};

function outlineOf(row: GangwayPiece, asset: CanonicalAsset): readonly FloorPoint[] {
  const { positionX: x, positionZ: z, scale } = row;
  if (asset.tableShape === "round") {
    const radius = (asset.widthM * scale) / 2 / Math.cos(Math.PI / ROUND_SIDES);
    return Array.from({ length: ROUND_SIDES }, (_, index) => {
      const angle = ((index + 0.5) * 2 * Math.PI) / ROUND_SIDES;
      return { x: x + radius * Math.cos(angle), z: z + radius * Math.sin(angle) };
    });
  }
  return turnedCorners({ x, z, rotationY: row.rotationY, widthM: asset.widthM, depthM: asset.depthM, scale });
}

const reachOf = (places: readonly number[]): Reach => ({ from: Math.min(...places), to: Math.max(...places) });

/** What stands on the floor. A stack is one thing: what stands on another piece has no floor of its own. */
function standingOn(rows: readonly GangwayPiece[]): readonly Standing[] {
  return rows.flatMap((row): Standing[] => {
    const asset = getCanonicalAssetById(row.assetDefinitionId);
    if (asset === undefined || DRESSINGS.has(asset.slug) || textOf(row, "stackBaseId") !== null) return [];
    const group = textOf(row, "groupId");
    const corners = outlineOf(row, asset);
    return [{
      id: row.id, asset, unit: group ?? row.id, isGrouped: group !== null, label: textOf(row, "displayLabel")?.trim() ?? null,
      outline: corners.map(({ x, z }) => ({ x, y: z })), box: { x: reachOf(corners.map(({ x }) => x)), z: reachOf(corners.map(({ z }) => z)) },
    }];
  });
}

/** What a piece with no name of its own is called: "round", "trestle", "bar counter". */
function kindOf(asset: CanonicalAsset): string {
  if (DINING_TABLE_ASSET_IDS.has(asset.id)) {
    if (asset.slug.startsWith("round-table")) return "round";
    if (asset.slug.startsWith("trestle")) return "trestle";
  }
  return asset.name.toLowerCase();
}

/** The piece as the venue reads it: "Table 4's chairs", "the stage", "the bar counter". `tables` holds the first dining table of each unit. */
function nameOf(piece: Standing, tables: ReadonlyMap<string, Standing>): string {
  const { asset } = piece;
  if (asset.slug === "dancefloor-panel") return "the dance floor";
  if (asset.category === "stage") return "the stage";
  const called = (one: Standing): string => one.label ?? `the ${kindOf(one.asset)}`;
  if (asset.category !== "chair") return called(piece);
  const table = piece.isGrouped ? tables.get(piece.unit) : undefined;
  return table === undefined ? "a chair" : `${called(table)}'s chairs`;
}

/** The floor of a gangway between two places of its run, no further than the room. */
function stretchOf({ along, from, to }: Pinch): FloorPoint[] {
  const { widthM, lengthM } = GRAND_HALL_FLOOR;
  const { thresholdM } = GANGWAY_GUIDANCE;
  const half = (along === "xMin" ? lengthM : widthM) / 2;
  const low = Math.max(from, -half);
  const high = Math.max(low, Math.min(to, half));
  if (along === "xMin") {
    const [near, far] = [-widthM / 2, -widthM / 2 + thresholdM];
    return [{ x: near, z: low }, { x: near, z: high }, { x: far, z: high }, { x: far, z: low }];
  }
  const [near, far] = along === "zMax" ? [lengthM / 2 - thresholdM, lengthM / 2] : [-thresholdM / 2, thresholdM / 2];
  return [{ x: low, z: near }, { x: high, z: near }, { x: high, z: far }, { x: low, z: far }];
}

const isUnderGuidance = (widthM: number): boolean => widthM < GANGWAY_GUIDANCE.thresholdM - 1e-9;

/**
 * Every place where these pieces narrow one of the Grand Hall's gangways under the guidance, the narrowest first and
 * all of them open: one for each gangway along a wall and each table with its chairs, or piece by itself, that stands
 * in it, and one for each two of those that face each other over the middle. Of a layout past GANGWAY_LIMITS the pairs
 * that stand closest are measured and the narrowest places listed, and the list says that it is not the whole of it.
 */
export function grandHallGangways(rows: readonly GangwayPiece[]): GangwayReview {
  const standing = standingOn(rows);
  const pinches = new Map<string, Pinch>();
  const note = (found: Pinch): void => {
    const key = gangwayReviewId(found.along, found.between);
    const known = pinches.get(key);
    pinches.set(key, known === undefined ? found : {
      ...(found.widthM < known.widthM ? found : known),
      from: Math.min(known.from, found.from), to: Math.max(known.to, found.to), pieceIds: new Set([...known.pieceIds, ...found.pieceIds]),
    });
  };

  for (const along of ["xMin", "zMax"] as const) {
    for (const piece of standing) {
      const widthM = Math.max(0, along === "xMin" ? piece.box.x.from + GRAND_HALL_FLOOR.widthM / 2 : GRAND_HALL_FLOOR.lengthM / 2 - piece.box.z.to);
      if (!isUnderGuidance(widthM)) continue;
      const run = along === "xMin" ? piece.box.z : piece.box.x;
      note({ along, between: [{ wall: along }, { unit: piece.unit }], narrowest: [piece], widthM, ...run, pieceIds: new Set([piece.id]) });
    }
  }

  // The middle: each table with its chairs stands on one side of it, the side that the middle of all of it is on, so a
  // chair that reaches over the line still counts with its table.
  const across = new Map<string, Reach>();
  for (const { unit, box } of standing) {
    const known = across.get(unit);
    across.set(unit, known === undefined ? box.z : { from: Math.min(known.from, box.z.from), to: Math.max(known.to, box.z.to) });
  }
  const isBefore = ({ unit, box }: Standing): boolean => {
    const { from, to } = across.get(unit) ?? box.z;
    return (from + to) / 2 < 0;
  };
  const [before, beyond] = [standing.filter(isBefore), standing.filter((piece) => !isBefore(piece))];
  const close: { readonly one: Standing; readonly other: Standing; readonly atLeastM: number }[] = [];
  for (const one of before) for (const other of beyond) {
    if (one.unit === other.unit) continue;
    // No nearer than their boxes are, either way: most pairs are settled here.
    const acrossM = Math.max(other.box.z.from - one.box.z.to, one.box.z.from - other.box.z.to);
    const alongM = Math.max(other.box.x.from - one.box.x.to, one.box.x.from - other.box.x.to);
    if (isUnderGuidance(acrossM) && alongM < GANGWAY_GUIDANCE.thresholdM) close.push({ one, other, atLeastM: Math.max(0, acrossM, alongM) });
  }
  const isCrammed = close.length > GANGWAY_LIMITS.pairs;
  if (isCrammed) close.sort((a, b) => a.atLeastM - b.atLeastM);
  for (const { one, other } of close.slice(0, GANGWAY_LIMITS.pairs)) {
    const widthM = polygonDistance(one.outline, other.outline);
    if (!isUnderGuidance(widthM)) continue;
    // Side by side, the stretch they share; on the slant, the stretch between them.
    const [from, to] = [Math.max(one.box.x.from, other.box.x.from), Math.min(one.box.x.to, other.box.x.to)].sort((a, b) => a - b);
    if (from === undefined || to === undefined) continue;
    note({
      along: "spine", between: [{ unit: one.unit }, { unit: other.unit }], narrowest: [one, other], widthM, from, to, pieceIds: new Set([one.id, other.id]),
    });
  }

  const tables = new Map<string, Standing>();
  for (const piece of standing) if (DINING_TABLE_ASSET_IDS.has(piece.asset.id) && !tables.has(piece.unit)) tables.set(piece.unit, piece);
  const nameOfGangway = new Map<HallGangway, string>(GRAND_HALL_GANGWAYS.map(({ along, name }) => [along, name]));
  const narrowest = [...pinches].sort(([, one], [, other]) => one.widthM - other.widthM || one.from - other.from);
  const items = narrowest.slice(0, GANGWAY_LIMITS.items).map(([id, pinch]): GangwayReviewItem => {
    const gangway = nameOfGangway.get(pinch.along) ?? pinch.along;
    const names = pinch.narrowest.map((piece) => nameOf(piece, tables));
    return {
      id,
      widthM: pinch.widthM,
      guidance: { ...GANGWAY_GUIDANCE },
      gangway,
      location: { kind: "polygon", points: stretchOf(pinch) },
      pieceIds: [...pinch.pieceIds],
      sides: pinch.along === "spine" ? names : [gangway, ...names],
      status: "open",
    };
  });
  return { items, ...(isCrammed || narrowest.length > items.length ? { hasMore: true as const } : {}) };
}
