import type { z } from "zod";
import {
  NEVER_CARRIED_KEYS,
  PLAN_DOCUMENT_FRAME,
  PLAN_DOCUMENT_SCHEMA,
  PlanCenterpieceSchema,
  PlanChairStyleSchema,
  PlanClothStyleSchema,
  PlanClothedSchema,
  PlanGroupIdSchema,
  PlanLabelSchema,
  PlanMetresSchema,
  PlanNoteSchema,
  PlanScaleSchema,
  PlanSortOrderSchema,
  PlanTableSettingSchema,
  PlanTiltSchema,
  PlanYawSchema,
  type PlanDocumentV1,
  type PlanPiece,
  type StoredPlanDocumentV1,
  type StoredPlanPiece,
} from "./plan-document.js";

// ---------------------------------------------------------------------------
// A document read from a plan's stored rows (T-925)
//
// Every plan today is its rows: one for each piece, with its place in columns
// and how it is dressed in a free-form record of details. documentFromRows
// turns them into the typed document, for every plan that is stored, and never
// refuses one:
//
//   - a detail the document has a field for, and can hold, is in that field;
//   - any other detail is kept in `stored`, under the key its row has it by,
//     and is in no document that travels, except the few keys that are nobody's
//     word about the piece (NEVER_CARRIED_KEYS), which are ignored;
//   - a note that cannot be held (too long, or not text) stays on its row and
//     goes nowhere, not into `stored` either. Its piece says it holds one,
//     whoever reads it;
//   - `unfit` names every known value that did not fit, so the server can say
//     so in its log by field and never by value.
// ---------------------------------------------------------------------------

/** A stored piece, as the database answers it. */
export interface PlanRow {
  readonly id: string;
  readonly assetDefinitionId: string;
  readonly positionX: string | number;
  readonly positionY: string | number;
  readonly positionZ: string | number;
  readonly rotationX: string | number;
  readonly rotationY: string | number;
  readonly rotationZ: string | number;
  readonly scale: string | number;
  readonly sortOrder: number;
  readonly metadata: unknown;
}

/** A stored value the document has a place for and cannot hold. */
export interface UnfitValue {
  readonly pieceId: string;
  /** The column or detail it is stored under; "metadata" for details that are not a record. */
  readonly field: string;
  /** Absent for a note: a note's words go nowhere but its row. */
  readonly value?: unknown;
}

export interface PlanFromRows {
  /** The document as a reader who is shown notes receives it. */
  readonly document: PlanDocumentV1;
  /** The same as the server keeps it: no note, and every other detail carried. */
  readonly stored: StoredPlanDocumentV1;
  readonly unfit: readonly UnfitValue[];
}

const NOTE = "notes";

type NumericColumn = "positionX" | "positionY" | "positionZ" | "rotationX" | "rotationY" | "rotationZ" | "scale";

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface PieceFromRow {
  readonly piece: PlanPiece;
  readonly stored: StoredPlanPiece;
}

function pieceFromRow(row: PlanRow, unfit: UnfitValue[]): PieceFromRow {
  const id = row.id.toLowerCase();

  // No route can write a number these schemas refuse. One put there by hand
  // reads as the plain value beside it, and is reported.
  const column = (field: NumericColumn, schema: z.ZodType<number>, plain: number): number => {
    const value = row[field];
    const read = typeof value === "string" && value.trim() === "" ? Number.NaN : Number(value);
    // Adding 0 turns a negative zero into the zero it is written as.
    if (schema.safeParse(read).success) return read + 0;
    unfit.push({ pieceId: id, field, value });
    return plain;
  };

  const details = isRecord(row.metadata) ? row.metadata : {};
  const carried = new Map<string, unknown>(
    Object.entries(details).filter(([key]) => !NEVER_CARRIED_KEYS.includes(key)),
  );
  if (row.metadata !== null && row.metadata !== undefined && !isRecord(row.metadata)) {
    carried.set("metadata", row.metadata);
    unfit.push({ pieceId: id, field: "metadata", value: row.metadata });
  }

  /** The detail, if its field can hold it; it is then no longer carried. */
  const detail = <T>(key: string, schema: z.ZodType<T>): T | undefined => {
    if (!carried.has(key)) return undefined;
    const value = carried.get(key);
    const fits = schema.safeParse(value);
    if (!fits.success) {
      unfit.push({ pieceId: id, field: key, value });
      return undefined;
    }
    carried.delete(key);
    return fits.data;
  };

  const groupId = detail("groupId", PlanGroupIdSchema.nullable());
  const clothed = detail("clothed", PlanClothedSchema);
  const clothStyle = detail("clothStyle", PlanClothStyleSchema);
  const tableSetting = detail("tableSetting", PlanTableSettingSchema);
  const chairStyle = detail("chairStyle", PlanChairStyleSchema);
  const centerpiece = detail("centerpiece", PlanCenterpieceSchema);
  const label = detail("displayLabel", PlanLabelSchema);

  const order = PlanSortOrderSchema.safeParse(row.sortOrder);
  if (!order.success) unfit.push({ pieceId: id, field: "sortOrder", value: row.sortOrder });

  const standing = {
    id,
    assetDefinitionId: row.assetDefinitionId.toLowerCase(),
    positionX: column("positionX", PlanMetresSchema, 0),
    positionY: column("positionY", PlanMetresSchema, 0),
    positionZ: column("positionZ", PlanMetresSchema, 0),
    rotationX: column("rotationX", PlanTiltSchema, 0),
    rotationY: column("rotationY", PlanYawSchema, 0),
    rotationZ: column("rotationZ", PlanTiltSchema, 0),
    scale: column("scale", PlanScaleSchema, 1),
    ...(order.success ? { sortOrder: order.data } : {}),
    ...(groupId === undefined ? {} : { groupId }),
    ...(clothed === undefined ? {} : { clothed }),
    ...(clothStyle === undefined ? {} : { clothStyle }),
    ...(tableSetting === undefined ? {} : { tableSetting }),
    ...(chairStyle === undefined ? {} : { chairStyle }),
    ...(centerpiece === undefined ? {} : { centerpiece }),
    ...(label === undefined ? {} : { label }),
  };

  return {
    piece: { ...standing, ...noteOn(details, id, unfit) },
    // Object.fromEntries makes every key the record's own, "__proto__" too.
    stored: carried.size === 0 ? standing : { ...standing, carried: Object.fromEntries(carried) },
  };
}

function noteOn(
  details: Readonly<Record<string, unknown>>,
  pieceId: string,
  unfit: UnfitValue[],
): { readonly notes: string } | { readonly noteHeld: true } | Record<string, never> {
  const value = Object.hasOwn(details, NOTE) ? details[NOTE] : undefined;
  if (value === undefined || value === null) return {};
  const note = PlanNoteSchema.safeParse(value);
  if (note.success) return { notes: note.data };
  unfit.push({ pieceId, field: NOTE });
  return { noteHeld: true };
}

const TABLE_NUMBER = /^table (\d+)$/iu;

/**
 * The number of a table's label that is only the word Table and a number, in any case, as the older planner writes
 * on every dining table it places; null for any other label, or none.
 */
export function planTableNumber(label: unknown): number | null {
  const match = typeof label === "string" ? TABLE_NUMBER.exec(label.trim()) : null;
  const number = match === null ? Number.NaN : Number(match[1]);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

interface OrderedRow {
  readonly row: PlanRow;
  readonly table: number | null;
}

/**
 * By sort order; among rows of one sort order, a piece labelled with a table's number first, by that number, and
 * then the rest; then by id. Today's 3D planner stores every piece it places at sort order 0, so most stored plans
 * will tie, and the Studio planner numbers dining tables by their order. So when every dining table of a plan has one
 * sort order and they wear Table 1 to N, each number once, they keep their numbers; otherwise Studio's first save
 * renumbers them in this order.
 */
function inOrder({ row: one, table: oneTable }: OrderedRow, { row: other, table: otherTable }: OrderedRow): number {
  if (one.sortOrder !== other.sortOrder) return one.sortOrder < other.sortOrder ? -1 : 1;
  if (oneTable !== otherTable) return (oneTable ?? Number.POSITIVE_INFINITY) < (otherTable ?? Number.POSITIVE_INFINITY) ? -1 : 1;
  return one.id < other.id ? -1 : one.id > other.id ? 1 : 0;
}

function orderedRow(row: PlanRow): OrderedRow {
  return { row, table: planTableNumber(isRecord(row.metadata) ? row.metadata["displayLabel"] : undefined) };
}

/**
 * The document a plan's rows give. Pure, and total: it answers for every row
 * the database can hold. Rows have no table sets, no rigid groups, no planned
 * guests of their own and no brief, so each of those is null; the plan's stored
 * guest count travels beside the document, never in it.
 */
export function documentFromRows(rows: readonly PlanRow[]): PlanFromRows {
  const unfit: UnfitValue[] = [];
  const read = rows.map(orderedRow).sort(inOrder).map(({ row }) => pieceFromRow(row, unfit));
  const frame = { schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME } as const;
  const beside = { rigidGroups: null, counts: { plannedGuests: null }, brief: null } as const;
  return {
    document: { ...frame, room: { pieces: read.map(({ piece }) => piece), tableSets: null }, ...beside },
    stored: { ...frame, room: { pieces: read.map(({ stored }) => stored), tableSets: null }, ...beside },
    unfit,
  };
}
