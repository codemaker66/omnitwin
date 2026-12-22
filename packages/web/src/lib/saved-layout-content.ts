import type { EditorObject } from "../stores/editor-store.js";
import { getCatalogueItem } from "./catalogue.js";

// ---------------------------------------------------------------------------
// Whether the server already holds a document (QoL D-X2).
//
// A save sent as the planner hides or closes may land after the page is gone,
// and a save's answer can be lost on the way back, so the page never hears
// that it landed. The server is then a revision ahead, and on revision numbers
// alone that reads as someone else's change, a conflict to settle. What the two
// hold settles it instead, as a matter of fact: every piece of the document is
// on the server under the id it was sent by (its own, or for a piece not yet
// answered the identity its planner sent it under: lib/unheard-save), stored as
// it was sent, and nothing else is there. A piece never sent cannot be there.
// Two pieces are never compared to decide whether they are one.
//
// Positions and scale are stored to the millimetre (numeric(8,3), (5,3)) and
// turns to five places (numeric(8,5)), so a kept value matches the stored one
// within half a unit of that precision. Sort order says nothing about the room
// and is not compared.
// ---------------------------------------------------------------------------

const METRE_TOLERANCE = 0.0005 + 1e-7;
const TURN_TOLERANCE = 0.000005 + 1e-9;

function within(a: number, b: number, tolerance: number): boolean {
  return Math.abs(a - b) <= tolerance;
}

/** The catalogue id the save sends for a piece (editorToBatch's rule). */
function savedAsset(object: EditorObject): string {
  return getCatalogueItem(object.assetDefinitionId)?.id ?? object.assetDefinitionId;
}

/** A cloth's style as the server keeps it: none without a cloth, black by default. */
function savedCloth(object: EditorObject): string | null {
  return object.clothed ? object.clothStyle ?? "black" : null;
}

function trimmedOrNull(value: string | null): string | null {
  const trimmed = (value ?? "").trim();
  return trimmed.length === 0 ? null : trimmed;
}

/** Everything the server keeps of a piece that a person can change: all but its id, its order, and what only the server says of it. */
export type SavedField = Exclude<keyof EditorObject, "id" | "sortOrder" | "noteHeld" | "putBackAs">;

/** For each, whether a piece as it would be stored has it as one that is stored does. A field added to the piece is asked for here. */
const SAME_SAVED: Readonly<Record<SavedField, (kept: EditorObject, stored: EditorObject) => boolean>> = {
  assetDefinitionId: (kept, stored) => savedAsset(kept) === savedAsset(stored),
  positionX: (kept, stored) => within(kept.positionX, stored.positionX, METRE_TOLERANCE),
  positionY: (kept, stored) => within(kept.positionY, stored.positionY, METRE_TOLERANCE),
  positionZ: (kept, stored) => within(kept.positionZ, stored.positionZ, METRE_TOLERANCE),
  rotationX: (kept, stored) => within(kept.rotationX, stored.rotationX, TURN_TOLERANCE),
  rotationY: (kept, stored) => within(kept.rotationY, stored.rotationY, TURN_TOLERANCE),
  rotationZ: (kept, stored) => within(kept.rotationZ, stored.rotationZ, TURN_TOLERANCE),
  scale: (kept, stored) => within(kept.scale, stored.scale, METRE_TOLERANCE),
  clothed: (kept, stored) => kept.clothed === stored.clothed,
  clothStyle: (kept, stored) => savedCloth(kept) === savedCloth(stored),
  tableSetting: (kept, stored) => kept.tableSetting === stored.tableSetting,
  chairStyle: (kept, stored) => trimmedOrNull(kept.chairStyle) === trimmedOrNull(stored.chairStyle),
  centerpiece: (kept, stored) => trimmedOrNull(kept.centerpiece) === trimmedOrNull(stored.centerpiece),
  groupId: (kept, stored) => kept.groupId === stored.groupId,
  label: (kept, stored) => (kept.label ?? "").trim() === (stored.label ?? "").trim(),
  notes: (kept, stored) => kept.notes === stored.notes,
};

const SAVED_FIELDS = Object.keys(SAME_SAVED) as readonly SavedField[];

/** Whether a piece as it would be stored has this as one that is stored does. */
export function sameSavedField(field: SavedField, kept: EditorObject, stored: EditorObject): boolean {
  return SAME_SAVED[field](kept, stored);
}

/** What a piece as it would be stored has otherwise than this one, as it is stored; all of it, where none is known. */
export function unsavedFields(kept: EditorObject, stored: EditorObject | undefined): readonly SavedField[] {
  return stored === undefined ? SAVED_FIELDS : SAVED_FIELDS.filter((field) => !SAME_SAVED[field](kept, stored));
}

/** One piece as it would be stored, against one as it is stored. */
export function sameSavedPiece(kept: EditorObject, stored: EditorObject): boolean {
  return SAVED_FIELDS.every((field) => SAME_SAVED[field](kept, stored));
}

/**
 * True when the server's document is exactly this one, each piece of it given
 * under the id it was sent by: every piece is there under that id, stored as
 * it was sent, and no other row is.
 */
export function holdsDocument(stored: readonly EditorObject[], sent: readonly EditorObject[]): boolean {
  if (stored.length !== sent.length) return false;
  const storedById = new Map(stored.map((object) => [object.id, object]));
  const seen = new Set<string>();
  for (const piece of sent) {
    const row = storedById.get(piece.id);
    if (row === undefined || seen.has(piece.id) || !sameSavedPiece(piece, row)) return false;
    seen.add(piece.id);
  }
  return true;
}
