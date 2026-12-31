import {
  CANONICAL_ASSETS,
  chosenCloth,
  clothColour,
  defaultPhaseForCategory,
  lineDressing,
  SETUP_PHASES,
  type LineTable,
  type ManifestRowV2,
  type Phase,
  type PhaseZone,
  type PieceDressing,
  type RowPosition,
  type SetupPhase,
  type Zone,
} from "@omnitwin/types";
import { classifyZoneV2, zoneSortKey, type RoomDimensions } from "./spatial-classifier-v2.js";

// ---------------------------------------------------------------------------
// Manifest Generator V2 — produces the phase > zone > row hierarchy
//
// Accessory expansion is now driven by a map passed in from the caller
// (loaded from the asset_accessories DB table), NOT a static TypeScript
// lookup. The generator is pure — it has no DB dependency itself.
//
// The caller (hallkeeper-sheet-v2-data.ts) loads the map from
// asset_accessories and passes it in keyed by parent_asset_id, the id each
// object carries as `assetDefinitionId`: two catalogue pieces may have the
// same name, and each brings only its own dressing. A caller whose objects
// carry no id keys the map by name instead.
// ---------------------------------------------------------------------------

export interface ManifestObjectV2 {
  readonly id: string;
  /** The catalogue piece this is; when given, its accessories are looked up by it. */
  readonly assetDefinitionId?: string;
  readonly assetName: string;
  readonly assetCategory: string;
  readonly positionX: number;
  readonly positionY: number;
  readonly positionZ: number;
  readonly rotationY: number;
  readonly chairCount: number;
  readonly groupId: string | null;
  /**
   * Planner-authored note attached to this specific placement. When the
   * manifest generator aggregates placements into a row, all distinct
   * notes get concatenated into the row's `notes` string. Empty / null
   * = no note.
   */
  readonly notes?: string | null;
  /** The planner's name for this piece ("Table 4"), from metadata.displayLabel. */
  readonly displayLabel?: string | null;
  /** What the plan dresses this table with (pieceDressing); null or left out where that is nothing. */
  readonly dressing?: PieceDressing | null;
  /** The catalogue footprint and the placement's scale, to size a laid floor. */
  readonly widthM?: number;
  readonly depthM?: number;
  readonly scale?: number;
}

/** One accessory rule, as loaded from the asset_accessories table. */
export interface AccessoryRule {
  readonly name: string;
  readonly category: string;
  readonly quantityPerParent: number;
  readonly phase: SetupPhase;
  readonly afterDepth: number;
}

/**
 * Map from a catalogue piece to its accessory rules, keyed by the piece's id;
 * by its name only where the objects carry no `assetDefinitionId`.
 */
export type AccessoryMap = ReadonlyMap<string, readonly AccessoryRule[]>;

interface WorkingRow {
  readonly phase: SetupPhase;
  readonly zone: Zone;
  readonly name: string;
  readonly category: string;
  readonly afterDepth: number;
  readonly isAccessory: boolean;
  qty: number;
  positions: RowPosition[];
  /** Distinct notes collected from the source placements. */
  notes: string[];
  /** The planner's names for the pieces ("Table 4"), and a laid floor's size. */
  labels: string[];
  /** Each piece the row counts, by name and with its dressing: the row says which of its tables have what. */
  tables: LineTable[];
}

export function manifestKey(row: Pick<WorkingRow, "phase" | "zone" | "name" | "afterDepth">): string {
  return `${row.phase}|${row.zone}|${row.name}|${String(row.afterDepth)}`;
}

/**
 * Merge a note from a placement into a row's notes list. Deduplicates
 * exact matches — if five tables all have the same "VIP table" note, we
 * record it once, not five times. Empty / whitespace-only notes are
 * dropped.
 */
function mergeNote(row: WorkingRow, note: string | null | undefined): void {
  if (note === null || note === undefined) return;
  const trimmed = note.trim();
  if (trimmed.length === 0) return;
  if (row.notes.includes(trimmed)) return;
  row.notes.push(trimmed);
}

/**
 * Generate a v2 manifest from placed objects + DB-loaded accessory rules.
 */
export function generateManifestV2(
  objects: readonly ManifestObjectV2[],
  room: RoomDimensions,
  accessories: AccessoryMap,
): {
  phases: Phase[];
  totals: {
    entries: { name: string; category: string; qty: number }[];
    totalRows: number;
    totalItems: number;
  };
} {
  const bucket = new Map<string, WorkingRow>();
  const groups = groupMembers(objects);
  const seating = seatGroupedChairs(groups);
  const floors = laidFloors(groups);
  const floorWords = laidFloorWords(objects);

  for (const obj of objects) {
    // A laid floor is one row of its panels, written below.
    if (obj.groupId !== null && floors.has(obj.groupId)) continue;

    const zone = classifyZoneV2(obj.positionX, obj.positionZ, room);
    if (obj.assetCategory === "chair") {
      // A chair seated at a table folds into that table's row. Any other
      // chair (ungrouped, or in a group with no table: a ceremony row someone
      // grouped) is listed as itself, so no chair ever leaves the sheet.
      if (seating.seatedChairs.has(obj.id)) {
        addAccessoriesForItem(bucket, obj, room, accessories);
        continue;
      }
      addRow(bucket, {
        phase: "furniture", zone, name: obj.assetName, category: "chair",
        afterDepth: 0, isAccessory: false, qty: 1, source: obj,
      });
      addAccessoriesForItem(bucket, obj, room, accessories);
      continue;
    }

    const chairCount = seating.chairsAtTable.get(obj.id) ?? 0;
    addRow(bucket, {
      phase: defaultPhaseForCategory(obj.assetCategory),
      zone,
      name: chairCount > 0 ? `${obj.assetName} with ${String(chairCount)} chairs` : obj.assetName,
      category: obj.assetCategory,
      afterDepth: 0,
      isAccessory: false,
      qty: 1,
      source: obj,
      label: obj.displayLabel ?? floorWords.get(obj.id),
    });
    addAccessoriesForItem(bucket, obj, room, accessories);
  }

  // Each group of panels: one row at its middle, however many floors it makes.
  // Ticks are kept by the row's key, so only the words tell the floors apart.
  for (const panels of floors.values()) {
    const middle = {
      x: panels.reduce((sum, panel) => sum + panel.positionX, 0) / panels.length,
      z: panels.reduce((sum, panel) => sum + panel.positionZ, 0) / panels.length,
    };
    const zone = classifyZoneV2(middle.x, middle.z, room);
    for (const panel of panels) {
      addRow(bucket, {
        phase: defaultPhaseForCategory(panel.assetCategory), zone, name: panel.assetName,
        category: panel.assetCategory, afterDepth: 0, isAccessory: false, qty: 1, source: panel, label: floorWords.get(panel.id),
      });
      addAccessoriesForItem(bucket, panel, room, accessories);
    }
  }

  return assemblePhases(bucket);
}

function groupMembers(objects: readonly ManifestObjectV2[]): Map<string, ManifestObjectV2[]> {
  const groups = new Map<string, ManifestObjectV2[]>();
  for (const obj of objects) {
    if (obj.groupId === null) continue;
    const members = groups.get(obj.groupId) ?? [];
    members.push(obj);
    groups.set(obj.groupId, members);
  }
  return groups;
}

/**
 * Where each grouped chair is set (release audit hallkeeper-ops-3): at the
 * nearest table in its group, so two tables grouped together each count only
 * their own chairs rather than all of them. A chair in a group with no table
 * is not seated, and is listed as itself. Ties go to the first table by id,
 * so the same layout always gives the same sheet.
 */
function seatGroupedChairs(groups: ReadonlyMap<string, readonly ManifestObjectV2[]>): {
  readonly chairsAtTable: ReadonlyMap<string, number>;
  readonly seatedChairs: ReadonlySet<string>;
} {
  const chairsAtTable = new Map<string, number>();
  const seatedChairs = new Set<string>();
  for (const members of groups.values()) {
    const tables = members.filter((member) => member.assetCategory === "table")
      .sort((a, b) => a.id.localeCompare(b.id));
    if (tables.length === 0) continue;
    for (const chair of members.filter((member) => member.assetCategory === "chair")) {
      let nearest = tables[0];
      let nearestDistance = Number.POSITIVE_INFINITY;
      for (const table of tables) {
        const distance = (table.positionX - chair.positionX) ** 2 + (table.positionZ - chair.positionZ) ** 2;
        if (distance < nearestDistance) {
          nearest = table;
          nearestDistance = distance;
        }
      }
      if (nearest === undefined) continue;
      chairsAtTable.set(nearest.id, (chairsAtTable.get(nearest.id) ?? 0) + 1);
      seatedChairs.add(chair.id);
    }
  }
  return { chairsAtTable, seatedChairs };
}

const DANCE_FLOOR_PANEL = /dance\s*floor\s*panel/iu;

/** Groups of dance-floor panels alone. What floors they make, one or more, laidFloorWords says. */
function laidFloors(groups: ReadonlyMap<string, readonly ManifestObjectV2[]>): Map<string, readonly ManifestObjectV2[]> {
  const floors = new Map<string, readonly ManifestObjectV2[]>();
  for (const [groupId, members] of groups) {
    if (members.length > 0 && members.every((member) => DANCE_FLOOR_PANEL.test(member.assetName))) floors.set(groupId, members);
  }
  return floors;
}

/** The widest gap a crew closes up, in metres: sheet-brief.ts allows the same between tables set end to end. */
const CLOSED_UP_M = 0.15;

/**
 * Whether two panels of one size lie side against side: turned alike, or by
 * quarter turns, at most CLOSED_UP_M apart and not only corner to corner.
 * Measured along the first one's own sides (turned-footprint.ts).
 */
function sideBySide(a: ManifestObjectV2, b: ManifestObjectV2): boolean {
  const [dx, dz] = [b.positionX - a.positionX, b.positionZ - a.positionZ];
  const [c, s] = [Math.cos(a.rotationY), Math.sin(a.rotationY)];
  const scale = a.scale ?? 1;
  const gaps = [Math.abs(c * dx - s * dz) - (a.widthM ?? 0) * scale, Math.abs(s * dx + c * dz) - (a.depthM ?? 0) * scale];
  return Math.abs(Math.sin(2 * (a.rotationY - b.rotationY))) < 0.05 && Math.max(...gaps) <= CLOSED_UP_M && Math.min(...gaps) < -CLOSED_UP_M;
}

/**
 * How the crew lays each dance-floor panel, by its id. Panels side by side are
 * one floor, however they are grouped: "Laid as one floor, 6 × 4 panels, 5.46 ×
 * 3.64 m", or without a size where they make no rectangle. More than one are
 * numbered from the left of the plan, "Dance floor 1 of 2 (5 × 5 panels, 4.55 ×
 * 4.55 m)", or "(24 panels)": a line says each of its words once, so two of one
 * size would read as one. Panels by themselves are said to be laid singly beside
 * a floor, so that the words account for all that the line counts.
 */
function laidFloorWords(objects: readonly ManifestObjectV2[]): ReadonlyMap<string, string> {
  // From the left, then from the top: each floor is found, and numbered, in that order, however the pieces are listed.
  const rest = new Set(objects.filter((obj) => DANCE_FLOOR_PANEL.test(obj.assetName))
    .sort((a, b) => a.positionX - b.positionX || a.positionZ - b.positionZ || a.id.localeCompare(b.id)));
  const words = new Map<string, string>();
  const floors: ManifestObjectV2[][] = [];
  for (const first of rest) {
    rest.delete(first);
    const floor = [first];
    // It grows while it is read: each panel brings those beside it.
    for (const panel of floor) for (const other of rest) if (sideBySide(panel, other)) { rest.delete(other); floor.push(other); }
    if (floor.length > 1) floors.push(floor);
    else words.set(first.id, "Other panels laid singly");
  }
  if (floors.length === 0) return new Map();
  for (const [index, floor] of floors.entries()) {
    const size = laidFloorSize(floor);
    const label = floors.length > 1 ? `Dance floor ${String(index + 1)} of ${String(floors.length)} (${size ?? `${String(floor.length)} panels`})`
      : `Laid as one floor${size === null ? "" : `, ${size}`}`;
    for (const panel of floor) words.set(panel.id, label);
  }
  return words;
}

const CENTIMETRES = 100;

/**
 * A full rectangle of panels as it is laid, "6 × 4 panels, 5.46 × 3.64 m", or
 * null for any other shape. Sizes come from the catalogue footprint and the
 * placement's scale; a quarter turn swaps a panel's width and depth.
 */
function laidFloorSize(panels: readonly ManifestObjectV2[]): string | null {
  const cell = (panel: ManifestObjectV2): string => `${String(Math.round(panel.positionX * CENTIMETRES))}|${String(Math.round(panel.positionZ * CENTIMETRES))}`;
  const xs = new Set(panels.map((panel) => Math.round(panel.positionX * CENTIMETRES)));
  const zs = new Set(panels.map((panel) => Math.round(panel.positionZ * CENTIMETRES)));
  if (xs.size * zs.size !== panels.length || new Set(panels.map(cell)).size !== panels.length) return null;
  const grid = `${String(xs.size)} × ${String(zs.size)} panels`;
  const [first] = panels;
  if (first?.widthM === undefined || first.depthM === undefined) return grid;
  const quarterTurned = Math.abs(Math.sin(first.rotationY)) > 0.5;
  const scale = first.scale ?? 1;
  const alongX = (quarterTurned ? first.depthM : first.widthM) * scale;
  const alongZ = (quarterTurned ? first.widthM : first.depthM) * scale;
  return `${grid}, ${(alongX * xs.size).toFixed(2)} × ${(alongZ * zs.size).toFixed(2)} m`;
}

/**
 * What a piece brings: its rules' items and, on a table for which the plan
 * chose a linen, one cloth of that colour. A rule's own cloth of the colour is
 * that one. Where the rules have none, the chosen cloth is a line of its own
 * (chosenCloth), white or black, and a cloth of another colour stays in the
 * store: no table has two. Where nothing is chosen the rules stand as they are,
 * since the plan keeps "None" and "nobody has said" alike.
 */
function withChosenCloth(obj: ManifestObjectV2, rules: readonly AccessoryRule[]): readonly AccessoryRule[] {
  const chosen = obj.dressing?.linen ?? null;
  if (chosen === null) return rules;
  const own = rules.find((rule) => clothColour(rule.name) === chosen) ?? chosenCloth(obj, chosen);
  const others = rules.filter((rule) => clothColour(rule.name) === null);
  return [own, ...others];
}

function addAccessoriesForItem(
  bucket: Map<string, WorkingRow>,
  obj: ManifestObjectV2,
  room: RoomDimensions,
  accessories: AccessoryMap,
): void {
  // By its id alone when it has one: a piece whose own entry has no rules
  // brings nothing, whatever another piece of its name brings.
  const brought = withChosenCloth(obj, accessories.get(obj.assetDefinitionId ?? obj.assetName) ?? []);
  if (brought.length === 0) return;
  const zone = classifyZoneV2(obj.positionX, obj.positionZ, room);
  for (const acc of brought) {
    // Accessories inherit their parent's note so a "VIP table" tablecloth
    // shows the context too — but they do NOT inherit positions, which
    // would just duplicate markers on the diagram.
    addRow(bucket, {
      phase: acc.phase,
      zone,
      name: acc.name,
      category: acc.category,
      afterDepth: acc.afterDepth,
      isAccessory: true,
      qty: acc.quantityPerParent,
      source: obj,
      skipPosition: true,
    });
  }
}

interface AddRowArgs {
  phase: SetupPhase;
  zone: Zone;
  name: string;
  category: string;
  afterDepth: number;
  isAccessory: boolean;
  qty: number;
  /** The placed object that contributed this row — used for positions + notes. */
  source: ManifestObjectV2;
  /** If true, don't attach position (for accessories). */
  skipPosition?: boolean;
  /** Overrides the source's own name for the row's labels (a laid floor's size). */
  label?: string;
}

/** The label a row takes from one contributing placement. */
function labelOf(args: AddRowArgs): string | null {
  if (args.isAccessory) return null;
  const label = (args.label ?? args.source.displayLabel ?? "").trim();
  return label.length > 0 ? label : null;
}

const TABLE_KINDS: ReadonlySet<string> = new Set(CANONICAL_ASSETS.filter((asset) => asset.category === "table").map((asset) => asset.name.toLowerCase()));

/**
 * The name that tells this table from the others of its line, or null. The
 * planner's "Name table" opens with the piece's own name filled in, and a
 * table that is swapped for another kind keeps the name it had: one that only
 * says what kind of piece it is would read as if it meant them all.
 */
function tellingName(args: AddRowArgs, label: string | null): string | null {
  const said = label?.toLowerCase();
  return said === undefined || said === args.source.assetName.trim().toLowerCase() || TABLE_KINDS.has(said) ? null : label;
}

function addRow(bucket: Map<string, WorkingRow>, args: AddRowArgs): void {
  const key = manifestKey(args);
  const existing = bucket.get(key);
  if (existing === undefined) {
    const row: WorkingRow = {
      phase: args.phase,
      zone: args.zone,
      name: args.name,
      category: args.category,
      afterDepth: args.afterDepth,
      isAccessory: args.isAccessory,
      qty: args.qty,
      positions: [],
      notes: [],
      labels: [],
      tables: [],
    };
    if (args.skipPosition !== true) {
      row.positions.push({
        objectId: args.source.id,
        x: args.source.positionX,
        z: args.source.positionZ,
        rotationY: args.source.rotationY,
      });
    }
    mergeNote(row, args.source.notes);
    const label = labelOf(args);
    if (label !== null && !row.labels.includes(label)) row.labels.push(label);
    if (!args.isAccessory) row.tables.push({ name: tellingName(args, label), dressing: args.source.dressing ?? null });
    bucket.set(key, row);
  } else {
    existing.qty += args.qty;
    if (args.skipPosition !== true) {
      existing.positions.push({
        objectId: args.source.id,
        x: args.source.positionX,
        z: args.source.positionZ,
        rotationY: args.source.rotationY,
      });
    }
    mergeNote(existing, args.source.notes);
    const label = labelOf(args);
    if (label !== null && !existing.labels.includes(label)) existing.labels.push(label);
    if (!args.isAccessory) existing.tables.push({ name: tellingName(args, label), dressing: args.source.dressing ?? null });
  }
}

function assemblePhases(bucket: Map<string, WorkingRow>): {
  phases: Phase[];
  totals: {
    entries: { name: string; category: string; qty: number }[];
    totalRows: number;
    totalItems: number;
  };
} {
  const byPhase = new Map<SetupPhase, Map<Zone, WorkingRow[]>>();
  for (const row of bucket.values()) {
    let zoneMap = byPhase.get(row.phase);
    if (zoneMap === undefined) {
      zoneMap = new Map();
      byPhase.set(row.phase, zoneMap);
    }
    let rows = zoneMap.get(row.zone);
    if (rows === undefined) {
      rows = [];
      zoneMap.set(row.zone, rows);
    }
    rows.push(row);
  }

  const phases: Phase[] = [];
  for (const phase of SETUP_PHASES) {
    const zoneMap = byPhase.get(phase);
    if (zoneMap === undefined) continue;
    const zones: PhaseZone[] = [];
    const sortedZones = [...zoneMap.entries()].sort(([a], [b]) => zoneSortKey(a) - zoneSortKey(b));
    for (const [zone, rows] of sortedZones) {
      rows.sort((a, b) => {
        if (a.afterDepth !== b.afterDepth) return a.afterDepth - b.afterDepth;
        return a.name.localeCompare(b.name);
      });
      zones.push({
        zone,
        rows: rows.map((r): ManifestRowV2 => {
          const dressing = lineDressing(r.tables);
          return {
            key: manifestKey(r),
            name: r.name,
            category: r.category,
            qty: r.qty,
            afterDepth: r.afterDepth,
            isAccessory: r.isAccessory,
            notes: r.notes.join(" · "),
            positions: [...r.positions],
            ...(r.labels.length > 0 ? { labels: [...r.labels] } : {}),
            ...(dressing.length > 0 ? { dressing } : {}),
          };
        }),
      });
    }
    phases.push({ phase, zones });
  }

  const totalsMap = new Map<string, { name: string; category: string; qty: number }>();
  let totalRows = 0;
  let totalItems = 0;
  for (const row of bucket.values()) {
    totalRows += 1;
    totalItems += row.qty;
    const k = `${row.name}|${row.category}`;
    const existing = totalsMap.get(k);
    if (existing === undefined) {
      totalsMap.set(k, { name: row.name, category: row.category, qty: row.qty });
    } else {
      existing.qty += row.qty;
    }
  }

  return {
    phases,
    totals: {
      entries: [...totalsMap.values()].sort((a, b) => a.name.localeCompare(b.name)),
      totalRows,
      totalItems,
    },
  };
}
