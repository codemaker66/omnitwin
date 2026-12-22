import {
  NEVER_CARRIED_KEYS,
  PlanNoteSchema,
  planContentDigest,
  type PlanDocumentV1,
  type StoredPlanDocumentV1,
  type StoredPlanPiece,
} from "./plan-document.js";
import { isPlanOpaqueGroupId } from "./plan-projection.js";
import type { PlanRow } from "./plan-rows.js";
import type { PlanSentDocumentV1 } from "./plan-save.js";

// ---------------------------------------------------------------------------
// Held notes (T-926): which notes a reader is given, how a stored document
// travels, and what the server keeps of a document a device sent.
//
// A note stays on its piece's own row and is in no stored document, because a
// note has to be removable. So a stored document gains its notes when it
// travels, and loses them, with anything else the device has no say over,
// when what a device sent is kept.
//
// Each piece is built field by field from the fields a stored piece has, here
// and nowhere else in this file: a key that is not one of them is neither kept
// nor sent on, whoever named it.
// ---------------------------------------------------------------------------

const NOTE = "notes";

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A stored note as a reader who is shown notes is given it. It must agree with documentFromRows for every stored value; a test over generated rows holds the two together. */
export function noteForReader(stored: unknown): { readonly notes: string } | { readonly noteHeld: true } | Record<string, never> {
  if (stored === undefined || stored === null) return {};
  const note = PlanNoteSchema.safeParse(stored);
  return note.success ? { notes: note.data } : { noteHeld: true };
}

/** What a row holds as its note, whatever it is: the row's own `notes`, when its details are a record. */
function noteOfRow(metadata: unknown): unknown {
  return isRecord(metadata) && Object.hasOwn(metadata, NOTE) ? metadata[NOTE] : undefined;
}

/**
 * The pieces and stack members whose note this reader is not given, by id: every stored note when notes are withheld; when they are shown, a note the schema cannot hold. The load's marks and the save's protection both come from this.
 *
 * An empty note is no note and holds nothing. The ids are in small letters, as a document writes them, in the order of the rows given.
 */
export function planHeldIds(rows: readonly Pick<PlanRow, "id" | "metadata">[], notesShown: boolean): readonly string[] {
  const held = (row: Pick<PlanRow, "id" | "metadata">): boolean => {
    const read = noteForReader(noteOfRow(row.metadata));
    if ("noteHeld" in read) return true;
    return !notesShown && "notes" in read && read.notes !== "";
  };
  return rows.filter(held).map((row) => row.id.toLowerCase());
}

/** The fields a stored piece and a stack member share: everything but a stack, a note and what the server alone keeps. */
type Standing<Group extends string | null> = Omit<StoredPlanPiece, "groupId" | "stacked" | "carried"> & { groupId?: Group | undefined };

/** A piece's own fields and no other key. One that is absent stays absent: absent, null and a value are three things. */
function standingOf<Group extends string | null>(piece: Standing<Group>): Standing<Group> {
  return {
    id: piece.id, assetDefinitionId: piece.assetDefinitionId,
    positionX: piece.positionX, positionY: piece.positionY, positionZ: piece.positionZ,
    rotationX: piece.rotationX, rotationY: piece.rotationY, rotationZ: piece.rotationZ,
    scale: piece.scale,
    ...(piece.sortOrder === undefined ? {} : { sortOrder: piece.sortOrder }),
    ...(piece.groupId === undefined ? {} : { groupId: piece.groupId }),
    ...(piece.clothed === undefined ? {} : { clothed: piece.clothed }),
    ...(piece.clothStyle === undefined ? {} : { clothStyle: piece.clothStyle }),
    ...(piece.tableSetting === undefined ? {} : { tableSetting: piece.tableSetting }),
    ...(piece.chairStyle === undefined ? {} : { chairStyle: piece.chairStyle }),
    ...(piece.centerpiece === undefined ? {} : { centerpiece: piece.centerpiece }),
    ...(piece.label === undefined ? {} : { label: piece.label }),
  };
}

/** A stored document as it travels to a reader who is shown notes: each row's note on its piece, or the mark. What the server alone keeps for a piece (`carried`) does not travel. */
export function travelFromStored(stored: StoredPlanDocumentV1, storedNoteOf: (id: string) => unknown): PlanDocumentV1 {
  const noted = <Group extends string | null>(piece: Standing<Group>) => ({ ...standingOf(piece), ...noteForReader(storedNoteOf(piece.id)) });
  const pieces = stored.room.pieces.map((piece) => {
    const base = noted(piece);
    return piece.stacked === undefined ? base : { ...base, stacked: piece.stacked.map((member) => noted(member)) };
  });
  return {
    schema: stored.schema, frame: stored.frame, room: { pieces, tableSets: stored.room.tableSets },
    rigidGroups: stored.rigidGroups, counts: { plannedGuests: stored.counts.plannedGuests }, brief: stored.brief,
  };
}

/** What the server kept for a piece, as a stored piece may hold it: a record, less the keys that are never carried, or nothing. */
function carriedKeys(kept: Readonly<Record<string, unknown>> | undefined): { carried?: Readonly<Record<string, unknown>> } {
  if (!isRecord(kept)) return {};
  const entries = Object.entries(kept).filter(([key]) => !NEVER_CARRIED_KEYS.includes(key));
  // Object.fromEntries makes every key the record's own, "__proto__" too.
  return entries.length === 0 ? {} : { carried: Object.fromEntries(entries) };
}

/**
 * Whether a document names a group under an opaque id (planOpaqueGroupId), wherever a document names a group: on a piece or in a table set. A stack member is in no group.
 *
 * Such an id is made from words a person wrote, and they can be found from it. So until it is made with a key only the server holds, or the erasure can find and replace it, no copy the server keeps stores one (contract section 10): a writer asks this first and refuses, and storedFromSent keeps no such document.
 */
export function planHoldsOpaqueGroup(document: { readonly room: { readonly pieces: readonly { readonly groupId?: string | null | undefined }[]; readonly tableSets: readonly { readonly groupId: string }[] | null } }): boolean {
  return document.room.pieces.some((piece) => typeof piece.groupId === "string" && isPlanOpaqueGroupId(piece.groupId))
    || (document.room.tableSets ?? []).some((set) => isPlanOpaqueGroupId(set.groupId));
}

/**
 * What the server keeps of a document a device sent: no note, and each piece's carried keys from the plan as it stands, by id. A client supplies no carried key.
 *
 * A document that names a group under an opaque id is not kept at all (planHoldsOpaqueGroup): a RangeError, because whoever stores must have asked and refused first.
 */
export function storedFromSent(document: PlanSentDocumentV1, carriedOf: (id: string) => Readonly<Record<string, unknown>> | undefined): StoredPlanDocumentV1 {
  if (planHoldsOpaqueGroup(document)) throw new RangeError("A group under an opaque id is kept in no stored document");
  const keep = <Group extends string | null>(piece: Standing<Group>) => ({ ...standingOf(piece), ...carriedKeys(carriedOf(piece.id)) });
  const pieces = document.room.pieces.map((piece) => {
    const base = keep(piece);
    return piece.stacked === undefined ? base : { ...base, stacked: piece.stacked.map((member) => keep(member)) };
  });
  return {
    schema: document.schema, frame: document.frame, room: { pieces, tableSets: document.room.tableSets },
    rigidGroups: document.rigidGroups, counts: { plannedGuests: document.counts.plannedGuests }, brief: document.brief,
  };
}

/** contentDigest of a stored document: what travels, less every note; `carried` is not in it (contract 1.1). */
export function planStoredContentDigest(stored: StoredPlanDocumentV1): string {
  return planContentDigest(travelFromStored(stored, () => undefined));
}
