import { z } from "zod";
import { sha256Hex, stableCanonicalJson, type CanonicalJsonValue } from "./canonical-json.js";
import { PlanBriefSchema, isEmptyPlanBrief } from "./plan-brief.js";
import { TableSettingTokenSchema } from "./plan-table-service.js";

// ---------------------------------------------------------------------------
// The plan document, version 1 (T-925)
//
// One room's layout as one typed record: its pieces in order, stacks inside
// their base, table services, labels, table sets, rigid groups and planned
// guests, and what somebody said of the event it is for (plan-brief.ts). It is
// what travels to and from a device (PlanDocumentV1). What the
// server keeps of it (StoredPlanDocumentV1) has no note on any piece, because
// a note has to be removable and stays on the piece's own row, and may carry
// keys that other services put on a piece, which never leave the server.
//
// Every object is strict: a key nobody named here is refused with its path.
// The schemas check and never change a value, so absent, null and a value stay
// three different things. Nothing about a guest is in the document.
//
// Any change of shape is a new schema name with a function that upgrades the
// old one. A reader that meets a name it does not know opens the plan to look
// at and never saves it. The contract is docs/engineering/studio-bridge.md.
// ---------------------------------------------------------------------------

export const PLAN_DOCUMENT_SCHEMA = "plan-document.v1";

/** Metres and radians, y up; x and z are the room outline's x and y, from the
 *  room's own origin. A positive yaw turns a piece's own x towards negative z. */
export const PLAN_DOCUMENT_FRAME = "real_m_v1";

/** The bounds a save is held to. A plan that already has more pieces still
 *  opens, so the schema does not refuse one; a route that accepts a document
 *  must refuse more than `pieces` before it reads them. */
export const PLAN_DOCUMENT_LIMITS = {
  /** Pieces, counting every stack member. */
  pieces: 1000,
  stackMembers: 15,
  tableSets: 1000,
  tableSetIds: 2000,
  rigidGroupIds: 2000,
} as const;

// --- Values ---------------------------------------------------------------

/** Text the database can keep: no null character and no half of a pair. */
function isWellFormedText(text: string): boolean {
  return !text.includes("\u0000") && !/\p{Surrogate}/u.test(text);
}

function planText(min: number, max: number) {
  return z.string().min(min).max(max).refine(isWellFormedText, "The text holds a character that cannot be stored");
}

/** An id in lower case, in any form the database's id column holds. */
export const PlanIdSchema = z.string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u, "Not an id in lower case");

/** Ties a chair to a dining table. No space and no "@", so it holds no
 *  address and no name written with a space. A row's group that is not of
 *  this form travels under an opaque id made from it (planOpaqueGroupId). */
export const PlanGroupIdSchema = planText(1, 120).regex(/^[^\s@]+$/u, "A group id holds no space and no @");

export const PlanMetresSchema = z.number().min(-99_999.999).max(99_999.999);
/** A turn about the upright axis: kept as it adds up, never brought into one circle. */
export const PlanYawSchema = z.number().gt(-1_000_000).lt(1_000_000);
export const PlanTiltSchema = z.number().gt(-1000).lt(1000);
export const PlanScaleSchema = z.number().min(0).max(100);
export const PlanSortOrderSchema = z.number().int().nonnegative();
export const PlanClothedSchema = z.boolean().nullable();
export const PlanClothStyleSchema = z.enum(["white", "black"]).nullable();
export const PlanTableSettingSchema = TableSettingTokenSchema.nullable();
export const PlanChairStyleSchema = planText(0, 40).nullable();
export const PlanCenterpieceSchema = planText(0, 80).nullable();
export const PlanLabelSchema = planText(1, 80);
export const PlanNoteSchema = planText(0, 500);

// --- Pieces ---------------------------------------------------------------

const PIECE_FIELDS = {
  id: PlanIdSchema,
  assetDefinitionId: PlanIdSchema,
  positionX: PlanMetresSchema,
  positionY: PlanMetresSchema,
  positionZ: PlanMetresSchema,
  rotationX: PlanTiltSchema,
  rotationY: PlanYawSchema,
  rotationZ: PlanTiltSchema,
  scale: PlanScaleSchema,
  /** Kept and never used: the order of `pieces` is the order. */
  sortOrder: PlanSortOrderSchema.optional(),
  clothed: PlanClothedSchema.optional(),
  clothStyle: PlanClothStyleSchema.optional(),
  tableSetting: PlanTableSettingSchema.optional(),
  chairStyle: PlanChairStyleSchema.optional(),
  centerpiece: PlanCenterpieceSchema.optional(),
  label: PlanLabelSchema.optional(),
} as const;

const NOTE_FIELDS = {
  /** An empty note is no note. */
  notes: PlanNoteSchema.optional(),
  /** Server to device only: the piece holds a note this reader is not shown,
   *  or one this schema cannot hold. */
  noteHeld: z.literal(true).optional(),
} as const;

/** A stack member belongs to no table. */
const MEMBER_FIELDS = { ...PIECE_FIELDS, groupId: z.null().optional() } as const;

/** A piece standing on the one below it, complete in itself. Its own place and
 *  angle may be out of date: it stands where its base stands. */
export const PlanStackMemberSchema = z.strictObject({ ...MEMBER_FIELDS, ...NOTE_FIELDS });
export type PlanStackMember = z.infer<typeof PlanStackMemberSchema>;

export const PlanPieceSchema = z.strictObject({
  ...PIECE_FIELDS,
  ...NOTE_FIELDS,
  groupId: PlanGroupIdSchema.nullable().optional(),
  /** From the bottom up, above this piece. */
  stacked: z.array(PlanStackMemberSchema).min(1).max(PLAN_DOCUMENT_LIMITS.stackMembers).optional(),
});
export type PlanPiece = z.infer<typeof PlanPieceSchema>;

/**
 * The keys of a row's details that are never carried. A note goes nowhere but
 * its row. `noteHeld` is a public read's word to its reader, and the other
 * three are the words a stored document's own rows are written with: on any
 * other row they are nobody's, and carried they would pass for those.
 */
export const NEVER_CARRIED_KEYS: readonly string[] = ["notes", "noteHeld", "serviceToken", "stackBaseId", "stackLevel"];

/** What other services put on a piece's row, and a known key whose value the
 *  document cannot hold. Kept on the server. */
export const CarriedPieceKeysSchema = z.custom<Readonly<Record<string, unknown>>>(
  (value) => typeof value === "object" && value !== null && !Array.isArray(value)
    && !NEVER_CARRIED_KEYS.some((key) => Object.hasOwn(value, key)),
  "Not a set of carried keys",
);

const StoredStackMemberSchema = z.strictObject({ ...MEMBER_FIELDS, carried: CarriedPieceKeysSchema.optional() });

export const StoredPlanPieceSchema = z.strictObject({
  ...PIECE_FIELDS,
  groupId: PlanGroupIdSchema.nullable().optional(),
  stacked: z.array(StoredStackMemberSchema).min(1).max(PLAN_DOCUMENT_LIMITS.stackMembers).optional(),
  carried: CarriedPieceKeysSchema.optional(),
});
export type StoredPlanPiece = z.infer<typeof StoredPlanPieceSchema>;

// --- The room and what stands beside it -----------------------------------

/** A dining table and the chairs laid out with it. Ids of pieces since removed
 *  are kept: changing a table's chair count reads them. */
export const PlanTableSetSchema = z.strictObject({
  groupId: PlanGroupIdSchema,
  ids: z.array(PlanIdSchema).max(PLAN_DOCUMENT_LIMITS.tableSetIds),
});
export type PlanTableSet = z.infer<typeof PlanTableSetSchema>;

const TableSetsSchema = z.array(PlanTableSetSchema).max(PLAN_DOCUMENT_LIMITS.tableSets)
  .refine((sets) => sets.reduce((sum, set) => sum + set.ids.length, 0) <= PLAN_DOCUMENT_LIMITS.tableSetIds,
    "Too many ids in the table sets")
  .nullable();

const RigidRowsSchema = z.array(z.array(PlanIdSchema).min(2).max(PLAN_DOCUMENT_LIMITS.rigidGroupIds))
  .max(PLAN_DOCUMENT_LIMITS.rigidGroupIds / 2);

/** Pieces that move as one. `prior` holds the other layout's groups, whose
 *  pieces need not be in the room. */
export const PlanRigidGroupsSchema = z.strictObject({ current: RigidRowsSchema, prior: RigidRowsSchema })
  .superRefine((groups, context) => {
    const ids = [...groups.current, ...groups.prior].flat();
    if (ids.length > PLAN_DOCUMENT_LIMITS.rigidGroupIds) {
      context.addIssue({ code: "custom", message: "Too many ids in the rigid groups" });
    }
    if (new Set(ids).size !== ids.length) {
      context.addIssue({ code: "custom", message: "A piece is in two rigid groups" });
    }
  });
export type PlanRigidGroups = z.infer<typeof PlanRigidGroupsSchema>;

const BESIDE_THE_ROOM = {
  rigidGroups: PlanRigidGroupsSchema.nullable(),
  counts: z.strictObject({ plannedGuests: z.number().int().min(1).max(999_999).nullable() }),
  /** The event, its running order and its guest flow (plan-brief.ts). Null when
   *  nobody has given any of it, and in no other way: one plan has one digest. */
  brief: PlanBriefSchema.refine((brief) => !isEmptyPlanBrief(brief), "A brief with nothing in it is no brief").nullable(),
} as const;

interface StandingPiece {
  readonly id: string;
  readonly assetDefinitionId: string;
  readonly stacked?: readonly { readonly id: string; readonly assetDefinitionId: string }[] | undefined;
}

/** Each id stands once, stacked or not, and a stack is of one kind of thing. */
function checkPieces(
  document: { readonly room: { readonly pieces: readonly StandingPiece[] } },
  context: z.core.$RefinementCtx,
): void {
  const seen = new Set<string>();
  const once = (id: string, path: (string | number)[]): void => {
    if (seen.has(id)) context.addIssue({ code: "custom", path: [...path, "id"], message: "Two pieces have this id" });
    seen.add(id);
  };
  document.room.pieces.forEach((piece, index) => {
    once(piece.id, ["room", "pieces", index]);
    piece.stacked?.forEach((member, level) => {
      const path = ["room", "pieces", index, "stacked", level];
      once(member.id, path);
      if (member.assetDefinitionId !== piece.assetDefinitionId) {
        context.addIssue({ code: "custom", path: [...path, "assetDefinitionId"], message: "A stack is of one kind of piece" });
      }
    });
  });
}

/** The document that travels to and from a device. */
export const PlanDocumentV1Schema = z.strictObject({
  schema: z.literal(PLAN_DOCUMENT_SCHEMA),
  frame: z.literal(PLAN_DOCUMENT_FRAME),
  room: z.strictObject({ pieces: z.array(PlanPieceSchema), tableSets: TableSetsSchema }),
  ...BESIDE_THE_ROOM,
}).superRefine(checkPieces);
export type PlanDocumentV1 = z.infer<typeof PlanDocumentV1Schema>;

/** The document the server keeps. It never leaves the server. */
export const StoredPlanDocumentV1Schema = z.strictObject({
  schema: z.literal(PLAN_DOCUMENT_SCHEMA),
  frame: z.literal(PLAN_DOCUMENT_FRAME),
  room: z.strictObject({ pieces: z.array(StoredPlanPieceSchema), tableSets: TableSetsSchema }),
  ...BESIDE_THE_ROOM,
}).superRefine(checkPieces);
export type StoredPlanDocumentV1 = z.infer<typeof StoredPlanDocumentV1Schema>;

/** How many pieces stand in the room, counting every stack member. */
export function planPieceCount(document: { readonly room: { readonly pieces: readonly StandingPiece[] } }): number {
  return document.room.pieces.reduce((sum, piece) => sum + 1 + (piece.stacked?.length ?? 0), 0);
}

// --- Notes, for a reader who is not shown them ----------------------------

interface NotedPiece { readonly notes?: string | undefined; readonly noteHeld?: true | undefined }

function noteWithheld<T extends NotedPiece>(piece: T): T {
  const { notes, ...rest } = piece;
  if (notes === undefined) return piece;
  // The rest of the piece as it was, and in place of a note the mark that it has one.
  const shown = notes === "" ? rest : { ...rest, noteHeld: true as const };
  return shown as T;
}

/** The document as a reader who is not shown notes receives it: each piece and
 *  stack member that holds a note says so in its place, and nothing else moves. */
export function withNotesWithheld(document: PlanDocumentV1): PlanDocumentV1 {
  const pieces = document.room.pieces.map((piece) => {
    const shown = noteWithheld(piece);
    return shown.stacked === undefined ? shown : { ...shown, stacked: shown.stacked.map(noteWithheld) };
  });
  return { ...document, room: { ...document.room, pieces } };
}

/**
 * The document as a reader receives it from whom `withheld` is kept back: a mark in place of each note, and no brief,
 * whether or not the plan has one. The same for the copy a device was given before, whoever reads it now.
 */
export function planDocumentShown(document: PlanDocumentV1, withheld: readonly ("notes" | "brief")[]): PlanDocumentV1 {
  const noted = withheld.includes("notes") ? withNotesWithheld(document) : document;
  return withheld.includes("brief") && noted.brief !== null ? { ...noted, brief: null } : noted;
}

// --- Digests --------------------------------------------------------------

type NotesInDigest = "as-read" | "none";

function digestOf(document: PlanDocumentV1, notes: NotesInDigest): string {
  const bare = <T extends NotedPiece>(piece: T): Omit<T, "notes" | "noteHeld"> & { notes?: string } => {
    const { notes: note, noteHeld: _mark, ...rest } = piece;
    return notes === "none" || note === undefined || note === "" ? rest : { ...rest, notes: note };
  };
  const pieces = document.room.pieces.map((piece) => {
    const { stacked, ...base } = bare(piece);
    return stacked === undefined ? base : { ...base, stacked: stacked.map(bare) };
  });
  // Over the JSON as a reader parses it, so a key with no value is not in it.
  const parsed = JSON.parse(JSON.stringify({ ...document, room: { ...document.room, pieces } })) as CanonicalJsonValue;
  return sha256Hex(stableCanonicalJson(parsed));
}

/**
 * The digest of a document as one reader was given it or sent it: SHA-256 of
 * its canonical JSON, less the marks of held notes and any empty note. Two
 * readers who are shown different notes have different digests of one plan.
 */
export function planDocumentDigest(document: PlanDocumentV1): string {
  return digestOf(document, "as-read");
}

/** The digest of what the plan holds, less every note: what stands in the room, and the event it is for. */
export function planContentDigest(document: PlanDocumentV1): string {
  return digestOf(document, "none");
}
