import { NEVER_CARRIED_KEYS, type PlanDocumentV1, type StoredPlanDocumentV1, type StoredPlanPiece } from "./plan-document.js";
import { PLAN_NUMBER_FIELDS, planTableNumber, type PlanRow } from "./plan-rows.js";
import { TABLE_SERVICE_PARTS, type TableSettingToken } from "./plan-table-service.js";

// ---------------------------------------------------------------------------
// The projection (T-926): the rows a stored plan document is written as, so
// the older planner and every service that reads rows see the same room.
//
// Everything here is pure. The rules are the contract's
// (docs/engineering/studio-bridge.md, 1.3, 1.4 and 1.9):
//
//   - one row for each piece and stack member, depth first, with the running
//     position as its order;
//   - a stack member stands where its base stands, and says whose it is;
//   - a row's details are what the server kept for the piece (`carried`) with
//     the document's own fields over them. A note is in no row made here: the
//     writer adds it;
//   - a table is called by one rule (tableLabel), so no two rows carry one
//     table number;
//   - each number is held to what its column can keep.
// ---------------------------------------------------------------------------

export interface ProjectedPlanRow {
  readonly id: string; readonly assetDefinitionId: string;
  readonly positionX: number; readonly positionY: number; readonly positionZ: number;
  readonly rotationX: number; readonly rotationY: number; readonly rotationZ: number;
  readonly scale: number; readonly sortOrder: number;
  /** The piece's carried keys with the keys of contract 1.3 and 1.4 over them. Never `notes`: the writer adds the note. */
  readonly metadata: Readonly<Record<string, unknown>> | null;
}

// --- Numbers, as the columns can keep them --------------------------------

const WHOLE_TURN = 2 * Math.PI;
/** Under this a turn is written as it is (contract 1.3): its column keeps three figures before the point. */
const TURN_KEPT_UNDER = 999;
/** The largest tilt its column keeps, numeric(8,5). The document admits a tilt just under 1000, which the column would round up to a number it cannot hold. */
const TILT_MOST = 999.99999;
const SCALE_LEAST = 0.001;
const SCALE_MOST = 99.999;

const held = (value: number, least: number, most: number): number => Math.min(most, Math.max(least, value));
/** Adding 0 turns a negative zero into the zero it is stored as. */
const turnOf = (turn: number): number => (Math.abs(turn) < TURN_KEPT_UNDER ? turn : turn % WHOLE_TURN) + 0;

type Standing = Pick<ProjectedPlanRow, "positionX" | "positionY" | "positionZ" | "rotationX" | "rotationY" | "rotationZ">;

function placeOf(piece: Standing): Standing {
  return {
    positionX: piece.positionX, positionY: piece.positionY, positionZ: piece.positionZ,
    rotationX: held(piece.rotationX, -TILT_MOST, TILT_MOST), rotationY: turnOf(piece.rotationY), rotationZ: held(piece.rotationZ, -TILT_MOST, TILT_MOST),
  };
}

// --- What a table is called ------------------------------------------------

/**
 * The catalogue's tables a dinner is seated at: every table but the poseur tables, the cake table and the ceremony
 * table, which is Studio's own rule. Written out by hand; a test holds the list to the catalogue by that rule.
 */
export const DINING_TABLE_ASSET_IDS: ReadonlySet<string> = new Set([
  "a1ef4d89-7786-5878-bee1-87b3fac28200", // round-table-6ft
  "c0d0b2df-23de-5265-81f3-2c06af79697d", // trestle-6ft
  "7b423ca2-9714-5cb2-919c-e938a5c39933", // trestle-4ft
  "b55671ff-925d-573f-bf11-359e15736557", // trestle-4ft-black
  "166ead7c-6eba-5462-8380-519e9ba8e4bd", // trestle-4ft-white
  "0275b4b9-1dc9-5af1-bd28-387d314abdf2", // trestle-6ft-black
  "b5ff8bd6-2cf9-574e-8102-256b7442313f", // trestle-6ft-white
  "dd53b7d4-7683-5e30-939f-d7190201e19f", // trestle-6ft-wooden
  "4a84c25a-a205-59d3-a821-869c99b51430", // round-table-6ft-black
  "aec69e97-d577-5931-ba13-8258dbdd9050", // round-table-6ft-white
  "e7336170-233c-518e-9af2-8fa3807c0e8a", // round-cafe-table-white
  "a14d8f4d-24fd-51df-b89b-68dcab56bf0e", // square-cafe-table-white
]);

/** The number of a label that is only the word Table and a number, in any case; null for any other label, or none. */
const numberWorn = (label: unknown): number | null => planTableNumber(label);

export interface TableLabel { readonly number: number | null; readonly written: string | null; readonly own: boolean }
/**
 * Contract 1.9, one function for the projection and, later, the facts: for every top-level piece, the number Studio gives it (dining tables only), the label its row wears, and whether that label is a person's own words.
 *
 * Studio numbers the dining tables from 1 in the order of the pieces and reads no label to do it. A dining table with
 * no label, or with one that is only the word Table and a number, wears its number in Studio. Any other label is a
 * person's words and is written as it is. On a piece that is not a dining table, a label that is only the word Table
 * and a number is written unless a dining table has that number, or an earlier piece wears it. So no two rows carry
 * one number.
 */
export function tableLabel(pieces: readonly Pick<StoredPlanPiece, "id" | "assetDefinitionId" | "label">[]): ReadonlyMap<string, TableLabel> {
  // The dining tables have the numbers 1 to however many there are.
  const tables = pieces.filter((piece) => DINING_TABLE_ASSET_IDS.has(piece.assetDefinitionId)).length;
  const worn = new Set<number>();
  const labels = new Map<string, TableLabel>();
  let next = 1;
  for (const piece of pieces) {
    const number = numberWorn(piece.label);
    if (DINING_TABLE_ASSET_IDS.has(piece.assetDefinitionId)) {
      const words = piece.label !== undefined && number === null ? piece.label : null;
      labels.set(piece.id, { number: next, written: words ?? `Table ${String(next)}`, own: words !== null });
      next += 1;
    } else if (piece.label === undefined) {
      labels.set(piece.id, { number: null, written: null, own: false });
    } else if (number === null) {
      labels.set(piece.id, { number: null, written: piece.label, own: true });
    } else {
      const free = number > tables && !worn.has(number);
      worn.add(number);
      labels.set(piece.id, { number: null, written: free ? piece.label : null, own: false });
    }
  }
  return labels;
}

/** The number the older planner wrote on each dining table, and whether Studio's numbers by piece order would equal them. These two may move into the plan read, with another shape. */
export function olderTableNumbers(document: PlanDocumentV1): readonly { readonly id: string; readonly number: number }[] {
  return document.room.pieces.flatMap((piece) => {
    const number = DINING_TABLE_ASSET_IDS.has(piece.assetDefinitionId) ? numberWorn(piece.label) : null;
    return number === null ? [] : [{ id: piece.id, number }];
  });
}
/** "none" when no dining table wears a number; "agrees" when each number worn is the one Studio gives that table; "differs" otherwise. */
export function tableNumbering(document: PlanDocumentV1): "agrees" | "differs" | "none" {
  const worn = olderTableNumbers(document);
  if (worn.length === 0) return "none";
  const labels = tableLabel(document.room.pieces);
  return worn.every(({ id, number }) => labels.get(id)?.number === number) ? "agrees" : "differs";
}

// --- A row's details -------------------------------------------------------

/** In place of a value: the document says this key is not on the row, whatever the server kept under it. */
const LEFT_OUT = Symbol("left out");

/** An id a group travels under when the document cannot hold its text (planOpaqueGroupId). Both planners make a group's id from a UUID, which is never of this form. */
const OPAQUE_GROUP = /^g-[0-9a-f]{32}$/u;

/** Whether a group's id is of the form a group travels under when the document cannot hold its text. No row and no stored document may hold one yet (contract section 10). */
export function isPlanOpaqueGroupId(groupId: string): boolean {
  return OPAQUE_GROUP.test(groupId);
}

type Dressed = Pick<StoredPlanPiece, "clothed" | "clothStyle" | "tableSetting" | "chairStyle" | "centerpiece" | "carried"> & {
  readonly groupId?: string | null | undefined;
};

/** `tableSetting` as today's readers know it, and the exact token beside it for a service (contract 1.3). */
function settingOf(token: TableSettingToken | null): [string, unknown][] {
  if (token === null || token === "dinner") return [["tableSetting", token]];
  const service = Number(token.slice("service-".length));
  return [["tableSetting", (service & TABLE_SERVICE_PARTS.plates) !== 0 ? "dinner" : null], ["serviceToken", token]];
}

/**
 * The details of one row: what the server kept for the piece, with the document's own fields over it.
 * `label` is what the rule for table names writes, or null. `stack` is what a stack member's row says of its stack: its
 * base and its level, and no group, since a stack is in its base's.
 */
function detailsOf(piece: Dressed, label: string | null, stack: readonly [string, unknown][]): Readonly<Record<string, unknown>> | null {
  const carried = Object.entries(piece.carried ?? {}).filter(([key]) => !NEVER_CARRIED_KEYS.includes(key));
  const typed: [string, unknown][] = [];
  // A group under an opaque id is not written: no row may hold one yet (contract 1.9, section 10). The text the
  // server kept for the group, when it kept one, stays on the row as it was.
  if (piece.groupId !== undefined && (piece.groupId === null || !OPAQUE_GROUP.test(piece.groupId))) typed.push(["groupId", piece.groupId]);
  // A null cloth is left out, as today's read of the rows expects.
  if (piece.clothed !== undefined) typed.push(["clothed", piece.clothed ?? LEFT_OUT]);
  if (piece.clothStyle !== undefined) typed.push(["clothStyle", piece.clothStyle]);
  if (piece.tableSetting !== undefined) typed.push(...settingOf(piece.tableSetting));
  if (piece.chairStyle !== undefined) typed.push(["chairStyle", piece.chairStyle]);
  if (piece.centerpiece !== undefined) typed.push(["centerpiece", piece.centerpiece]);
  if (label !== null) typed.push(["displayLabel", label]);
  // A label the server kept because no document can hold it may still read as a table's number: it is not written.
  else if (numberWorn(piece.carried?.["displayLabel"]) !== null) typed.push(["displayLabel", LEFT_OUT]);
  typed.push(...stack);

  // Later entries lie over earlier ones. Object.fromEntries makes every key the record's own, "__proto__" too.
  const details = new Map<string, unknown>([...carried, ...typed]);
  for (const [key, value] of details) if (value === LEFT_OUT) details.delete(key);
  return details.size === 0 ? null : Object.fromEntries(details);
}

/** The rows a stored document is written as (contract 1.9). Pure: the same document gives the same rows. */
export function projectPlanDocument(stored: StoredPlanDocumentV1): readonly ProjectedPlanRow[] {
  const labels = tableLabel(stored.room.pieces);
  const rows: ProjectedPlanRow[] = [];
  for (const piece of stored.room.pieces) {
    const place = placeOf(piece);
    rows.push({
      id: piece.id, assetDefinitionId: piece.assetDefinitionId, ...place, scale: held(piece.scale, SCALE_LEAST, SCALE_MOST),
      sortOrder: rows.length, metadata: detailsOf(piece, labels.get(piece.id)?.written ?? null, []),
    });
    for (const [index, member] of (piece.stacked ?? []).entries()) {
      // A member is no dining table and takes no number: its label is written only when it is a person's words.
      const label = member.label !== undefined && numberWorn(member.label) === null ? member.label : null;
      rows.push({
        id: member.id, assetDefinitionId: member.assetDefinitionId, ...place, scale: held(member.scale, SCALE_LEAST, SCALE_MOST),
        sortOrder: rows.length, metadata: detailsOf(member, label, [["groupId", LEFT_OUT], ["stackBaseId", piece.id], ["stackLevel", index + 1]]),
      });
    }
  }
  return rows;
}

// --- A row as stored, and the verifier's comparison ------------------------

/**
 * A number as a numeric column of `places` decimal places keeps it. The writer sends the number as text, the shortest
 * that reads back as the same number, and the column rounds that text, a half away from zero. So the rounding is done
 * here on the same text and in whole numbers: 1.0005 is kept as 1.001, though the nearest number a device can hold is a
 * hair under it.
 */
function asColumnKeeps(value: number, places: number): number {
  if (!Number.isFinite(value)) return value;
  const [mantissa = "0", exponent = "0"] = String(Math.abs(value)).split("e");
  const [whole = "0", fraction = ""] = mantissa.split(".");
  // The number is `digits` with its point moved `scale` places to the left.
  let digits = BigInt(whole + fraction);
  let scale = fraction.length - Number(exponent);
  if (scale < 0) {
    digits *= 10n ** BigInt(-scale);
    scale = 0;
  }
  if (scale > places) {
    const unit = 10n ** BigInt(scale - places);
    digits = digits / unit + ((digits % unit) * 2n >= unit ? 1n : 0n);
    scale = places;
  }
  return Number(`${value < 0 ? "-" : ""}${digits.toString()}e-${String(scale)}`) + 0;
}

/** The row as its columns keep it: positions numeric(8,3), turns numeric(8,5), scale numeric(5,3) (db/schema.ts:749-755). */
export function rowAsStored(row: ProjectedPlanRow): ProjectedPlanRow {
  return {
    ...row,
    positionX: asColumnKeeps(row.positionX, 3), positionY: asColumnKeeps(row.positionY, 3), positionZ: asColumnKeeps(row.positionZ, 3),
    rotationX: asColumnKeeps(row.rotationX, 5), rotationY: asColumnKeeps(row.rotationY, 5), rotationZ: asColumnKeeps(row.rotationZ, 5),
    scale: asColumnKeeps(row.scale, 3),
  };
}

/** Never a value. */
export interface ProjectionDifference { readonly id: string; readonly field: string }

/** What is compared of a row beside its details. A row's write token, its plan and its dates are not the projection's. */
const COMPARED_NUMBERS: readonly ((typeof PLAN_NUMBER_FIELDS)[number] | "sortOrder")[] = [...PLAN_NUMBER_FIELDS, "sortOrder"];
/** The keys of a row's details that the projection itself writes, in the order a difference in them is named. */
const WRITTEN_KEYS: readonly string[] = [
  "groupId", "clothed", "clothStyle", "tableSetting", "serviceToken", "chairStyle", "centerpiece", "displayLabel", "stackBaseId", "stackLevel",
];
/** The writer adds the note, and a retention pass or an erasure may change it: it is not the projection's. */
const NOTE_KEY = "notes";

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Whether two values are the same JSON: the order of an object's keys is nothing, and a key with no value is no key. */
function sameJson(one: unknown, other: unknown): boolean {
  if (Array.isArray(one) || Array.isArray(other)) {
    return Array.isArray(one) && Array.isArray(other) && one.length === other.length && one.every((entry, index) => sameJson(entry, other[index]));
  }
  if (!isRecord(one) || !isRecord(other)) return one === other;
  const keys = (record: Readonly<Record<string, unknown>>): string[] => Object.keys(record).filter((key) => record[key] !== undefined);
  return keys(one).length === keys(other).length && keys(one).every((key) => Object.hasOwn(other, key) && sameJson(one[key], other[key]));
}

/** A stored column as a number: text that is not a number, blank text too, is no number. */
function columnNumber(value: string | number): number {
  return typeof value === "string" && value.trim() === "" ? Number.NaN : Number(value) + 0;
}

function detailDifferences(stored: unknown, projected: Readonly<Record<string, unknown>> | null): string[] {
  if (stored !== null && stored !== undefined && !isRecord(stored)) return ["metadata"];
  const kept = stored ?? {};
  const made = projected ?? {};
  const differs = (key: string): boolean => Object.hasOwn(kept, key) !== Object.hasOwn(made, key) || !sameJson(kept[key], made[key]);
  const fields = WRITTEN_KEYS.filter(differs).map((key) => `metadata.${key}`);
  // Another service's key is that service's: neither it nor its value is named.
  const others = [...new Set([...Object.keys(kept), ...Object.keys(made)])].filter((key) => key !== NOTE_KEY && !WRITTEN_KEYS.includes(key));
  return others.some(differs) ? [...fields, "metadata.other"] : fields;
}

/**
 * What the verifier of I1 compares: stored rows, without notes and write tokens, against the projection after rowAsStored.
 *
 * Each difference is named by the piece's id and the field: a column, `metadata.<key>` for a key the projection writes,
 * `metadata.other` for any other key (once for a row), `metadata` when the stored details are not a record,
 * `row-missing` for a row the projection has and the rows lack, `row-extra` for the reverse. An id is one id
 * however its letters are written. The answer is in the projection's order, then the rows that are too many.
 */
export function projectionDifferences(rows: readonly PlanRow[], stored: StoredPlanDocumentV1): readonly ProjectionDifference[] {
  const differences: ProjectionDifference[] = [];
  const kept = new Map<string, PlanRow>();
  const twice: string[] = [];
  for (const row of rows) {
    const id = row.id.toLowerCase();
    if (kept.has(id)) twice.push(id);
    else kept.set(id, row);
  }
  for (const projected of projectPlanDocument(stored).map(rowAsStored)) {
    const id = projected.id.toLowerCase();
    const row = kept.get(id);
    if (row === undefined) {
      differences.push({ id, field: "row-missing" });
      continue;
    }
    kept.delete(id);
    if (row.assetDefinitionId.toLowerCase() !== projected.assetDefinitionId.toLowerCase()) differences.push({ id, field: "assetDefinitionId" });
    for (const field of COMPARED_NUMBERS) if (columnNumber(row[field]) !== projected[field]) differences.push({ id, field });
    for (const field of detailDifferences(row.metadata, projected.metadata)) differences.push({ id, field });
  }
  for (const id of [...kept.keys(), ...twice]) differences.push({ id, field: "row-extra" });
  return differences;
}

/**
 * Contract 1.9, "added, removed or moved": the set of top-level ids differs, or what a top-level piece covers of the
 * floor does, as stored: its place, its angles, its scale or its kind. Stack members and dressing do not count.
 */
export function layoutMoved(before: readonly ProjectedPlanRow[], after: readonly ProjectedPlanRow[]): boolean {
  const standing = (rows: readonly ProjectedPlanRow[]): Map<string, ProjectedPlanRow> =>
    new Map(rows.filter((row) => row.metadata?.["stackBaseId"] === undefined).map((row) => [row.id.toLowerCase(), rowAsStored(row)]));
  const was = standing(before);
  const is = standing(after);
  if (was.size !== is.size) return true;
  for (const [id, row] of is) {
    const earlier = was.get(id);
    if (earlier === undefined) return true;
    if (earlier.assetDefinitionId.toLowerCase() !== row.assetDefinitionId.toLowerCase() || PLAN_NUMBER_FIELDS.some((field) => earlier[field] !== row[field])) return true;
  }
  return false;
}
