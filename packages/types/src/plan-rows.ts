import { z } from "zod";
import { sha256Hex } from "./canonical-layout-snapshot.js";
import {
  NEVER_CARRIED_KEYS,
  PLAN_DOCUMENT_FRAME,
  PLAN_DOCUMENT_SCHEMA,
  PlanCenterpieceSchema,
  PlanChairStyleSchema,
  PlanClothStyleSchema,
  PlanClothedSchema,
  PlanGroupIdSchema,
  PlanIdSchema,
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
//   - a group the document cannot hold as it is written travels under an
//     opaque id made from it (planOpaqueGroupId), so chairs stay with their
//     table, and stays on the server as it is stored;
//   - any other detail is kept in `stored`, under the key its row has it by,
//     and is in no document that travels, except the few keys that are nobody's
//     word about the piece (NEVER_CARRIED_KEYS), which are ignored;
//   - a number no writer makes stands as 0, or as 1 for a scale;
//   - a note that cannot be held (too long, or not text) stays on its row and
//     goes nowhere, not into `stored` either. Its piece says it holds one,
//     whoever reads it;
//   - `decisions` names, piece by piece, every value of the document's own
//     fields that it does not carry as it is stored: by the piece's id, the
//     field and why, never by the value. It travels in the answer;
//   - `unfit` names every known value that did not fit, with the value, for the
//     server alone, so it can say so in its log by field and never by value.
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

/** The columns a piece is placed, turned and sized by. */
export const PLAN_NUMBER_FIELDS = ["positionX", "positionY", "positionZ", "rotationX", "rotationY", "rotationZ", "scale"] as const;
type NumberField = (typeof PLAN_NUMBER_FIELDS)[number];

/** The document's names for what a row keeps beside its numbers; "details" for a row's details that are not a record. */
export const PLAN_KEPT_FIELDS = [
  "sortOrder", "groupId", "clothed", "clothStyle", "tableSetting", "chairStyle", "centerpiece", "label", "details",
] as const;
type KeptField = (typeof PLAN_KEPT_FIELDS)[number];

/**
 * What the answer says of one stored value of a piece that the document does not carry as it is stored: the piece's
 * id, the document's name for the field, and why, and never the value, which may be a person's words.
 *
 * - `number-replaced`: a number no writer makes (no number, or past the field's bound) stands as 0, or 1 for a scale.
 *   The stored number stays on its row. A plan that holds one is not as stored.
 * - `group-opaque`: a group whose text the document cannot hold travels under an opaque id made from it
 *   (planOpaqueGroupId). Every piece of that group has the same id.
 * - `kept-on-server`: a detail the document cannot hold stays on the server with its piece, and the piece travels
 *   without it; "details" when the row's details are not a record at all.
 * - `note-unreadable`: a note the document cannot hold stays on its row, and the piece is marked as holding one. Given
 *   only to a reader who is shown notes: to any other the note is withheld either way.
 */
export const PlanDecisionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ id: PlanIdSchema, kind: z.literal("number-replaced"), field: z.enum(PLAN_NUMBER_FIELDS) }),
  z.strictObject({ id: PlanIdSchema, kind: z.literal("group-opaque"), field: z.literal("groupId") }),
  z.strictObject({ id: PlanIdSchema, kind: z.literal("kept-on-server"), field: z.enum(PLAN_KEPT_FIELDS) }),
  z.strictObject({ id: PlanIdSchema, kind: z.literal("note-unreadable"), field: z.literal("notes") }),
]);
export type PlanDecision = z.infer<typeof PlanDecisionSchema>;

/** The name of the rule an opaque group id is made by, which is part of what is hashed. */
export const PLAN_OPAQUE_GROUP_RULE = "venviewer.plan-group.v1";

/**
 * The id a stored group travels under when the document cannot hold its text: "g-" and 32 lower-case hex digits, the
 * first 128 bits of the SHA-256 of three lines, the rule's name, the plan's id and the stored text as JSON text.
 *
 * The three lines are joined by one line feed each, none at the end; the plan's id is in lower case, the text is
 * written by JSON.stringify as stored, and the whole is hashed as UTF-8.
 *
 * It is the same for every piece of the group in the plan, on every read, and differs between plans, so the same text
 * in two plans cannot be matched by its id. It holds none of the text, but it is not secret: the rule is public and
 * whoever holds the plan holds its id, so candidate texts can be hashed and compared, and a short or common text, a
 * name among them, can be found from the id by trying texts. It keeps the text out of the document, and nothing more.
 * So nothing may store one until it is made with a key only the server holds, or until erasure can find and replace
 * it. Two texts in one plan share an id only if 128 bits of SHA-256 collide. A stored group that is written as an id of
 * this form joins that group: only a writer of the plan can store one, and it can as well store the group's own text.
 */
export function planOpaqueGroupId(planId: string, storedText: string): string {
  // JSON text tells every text apart, half of a pair of characters too, and holds no line break of its own.
  return `g-${sha256Hex(`${PLAN_OPAQUE_GROUP_RULE}\n${planId.toLowerCase()}\n${JSON.stringify(storedText)}`).slice(0, 32)}`;
}

export interface PlanFromRows {
  /** The document as a reader who is shown notes receives it. */
  readonly document: PlanDocumentV1;
  /** The same as the server keeps it: no note, and every other detail carried. */
  readonly stored: StoredPlanDocumentV1;
  /** In the order of the document's pieces. */
  readonly decisions: readonly PlanDecision[];
  readonly unfit: readonly UnfitValue[];
}

const NOTE = "notes";

/** What a read says of the values it could not carry as stored. */
interface Said {
  readonly unfit: UnfitValue[];
  readonly decisions: PlanDecision[];
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

interface PieceFromRow {
  readonly piece: PlanPiece;
  readonly stored: StoredPlanPiece;
}

function pieceFromRow(row: PlanRow, planId: string, { unfit, decisions }: Said): PieceFromRow {
  const id = row.id.toLowerCase();

  // No route can write a number these schemas refuse. One put there by hand
  // reads as the plain value beside it, and is reported.
  const column = (field: NumberField, schema: z.ZodType<number>, plain: number): number => {
    const value = row[field];
    const read = typeof value === "string" && value.trim() === "" ? Number.NaN : Number(value);
    // Adding 0 turns a negative zero into the zero it is written as.
    if (schema.safeParse(read).success) return read + 0;
    unfit.push({ pieceId: id, field, value });
    decisions.push({ id, kind: "number-replaced", field });
    return plain;
  };

  const details = isRecord(row.metadata) ? row.metadata : {};
  const carried = new Map<string, unknown>(
    Object.entries(details).filter(([key]) => !NEVER_CARRIED_KEYS.includes(key)),
  );
  if (row.metadata !== null && row.metadata !== undefined && !isRecord(row.metadata)) {
    carried.set("metadata", row.metadata);
    unfit.push({ pieceId: id, field: "metadata", value: row.metadata });
    decisions.push({ id, kind: "kept-on-server", field: "details" });
  }

  /** The detail, if its field can hold it; it is then no longer carried. */
  const detail = <T>(key: string, schema: z.ZodType<T>, field: KeptField): T | undefined => {
    if (!carried.has(key)) return undefined;
    const value = carried.get(key);
    const fits = schema.safeParse(value);
    if (!fits.success) {
      unfit.push({ pieceId: id, field: key, value });
      // Any text is a group to the older planner, which moves a table and its chairs together by it.
      decisions.push(field === "groupId" && typeof value === "string" ? { id, kind: "group-opaque", field } : { id, kind: "kept-on-server", field });
      return undefined;
    }
    carried.delete(key);
    return fits.data;
  };

  const stated = detail("groupId", PlanGroupIdSchema.nullable(), "groupId");
  const kept = carried.get("groupId");
  const groupId = stated === undefined && typeof kept === "string" ? planOpaqueGroupId(planId, kept) : stated;
  const clothed = detail("clothed", PlanClothedSchema, "clothed");
  const clothStyle = detail("clothStyle", PlanClothStyleSchema, "clothStyle");
  const tableSetting = detail("tableSetting", PlanTableSettingSchema, "tableSetting");
  const chairStyle = detail("chairStyle", PlanChairStyleSchema, "chairStyle");
  const centerpiece = detail("centerpiece", PlanCenterpieceSchema, "centerpiece");
  const label = detail("displayLabel", PlanLabelSchema, "label");

  const order = PlanSortOrderSchema.safeParse(row.sortOrder);
  if (!order.success) {
    unfit.push({ pieceId: id, field: "sortOrder", value: row.sortOrder });
    decisions.push({ id, kind: "kept-on-server", field: "sortOrder" });
  }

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
    piece: { ...standing, ...noteOn(details, id, { unfit, decisions }) },
    // Object.fromEntries makes every key the record's own, "__proto__" too.
    stored: carried.size === 0 ? standing : { ...standing, carried: Object.fromEntries(carried) },
  };
}

function noteOn(
  details: Readonly<Record<string, unknown>>,
  pieceId: string,
  { unfit, decisions }: Said,
): { readonly notes: string } | { readonly noteHeld: true } | Record<string, never> {
  const value = Object.hasOwn(details, NOTE) ? details[NOTE] : undefined;
  if (value === undefined || value === null) return {};
  const note = PlanNoteSchema.safeParse(value);
  if (note.success) return { notes: note.data };
  unfit.push({ pieceId, field: NOTE });
  decisions.push({ id: pieceId, kind: "note-unreadable", field: NOTE });
  return { noteHeld: true };
}

const TABLE_NUMBER = /^table (\d+)$/iu;

/**
 * The number of a label that is only the word Table and a number, in any case, the form the older planner writes on a
 * dining table while its table numbers are on (they are off unless a device asks for its newer frame); null for any
 * other label, or none.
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
 * then the rest; then by id. The older planner stores a piece placed in its 3D room at sort order 0, so in a row plan
 * many pieces may tie, and the Studio planner numbers dining tables by their order. When every dining table of a plan
 * has one sort order and wears Table 1 to N, each number once, they keep those numbers; tables with no such label, as
 * the older planner stores them unless its table numbers are on, come in the order of their ids. How an older plan
 * keeps the numbers its organiser saw is not settled here.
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
 * guest count travels beside the document, never in it. The plan's id is what
 * an opaque group id is made with.
 */
export function documentFromRows(rows: readonly PlanRow[], planId: string): PlanFromRows {
  const said: Said = { unfit: [], decisions: [] };
  const read = rows.map(orderedRow).sort(inOrder).map(({ row }) => pieceFromRow(row, planId, said));
  const frame = { schema: PLAN_DOCUMENT_SCHEMA, frame: PLAN_DOCUMENT_FRAME } as const;
  const beside = { rigidGroups: null, counts: { plannedGuests: null }, brief: null } as const;
  return {
    document: { ...frame, room: { pieces: read.map(({ piece }) => piece), tableSets: null }, ...beside },
    stored: { ...frame, room: { pieces: read.map(({ stored }) => stored), tableSets: null }, ...beside },
    decisions: said.decisions,
    unfit: said.unfit,
  };
}
