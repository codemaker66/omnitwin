import type { FloorPlanPoint } from "@omnitwin/types";
import type { EditorObject } from "../stores/editor-store.js";
import { describePieces } from "./editor-save-status.js";
import { heldNotePieceNamed } from "./guest-plan-notes.js";
import { refusedBySave } from "./room-edge.js";

// ---------------------------------------------------------------------------
// A save refused for a piece outside the room (422 PLACEMENT_OUT_OF_BOUNDS):
// which piece, in words a person can act on.
//
// The API refuses a new or moved piece whose centre is off the room's stored
// outline, and names it only by its place in what was sent. The planner asks
// the same rule of what it holds (lib/room-edge refusedBySave: each piece
// against where the last landed save left it), so it can say which piece
// stands outside now, and select it. Once the piece is back inside, the next
// change saves.
// ---------------------------------------------------------------------------

/** The API's code for a save refused for a piece outside the room. */
export const PLACEMENT_OUT_OF_BOUNDS_CODE = "PLACEMENT_OUT_OF_BOUNDS";

/** What the planner holds that says which pieces a save would be refused for. */
export interface OutsideRoomFacts {
  readonly objects: readonly EditorObject[];
  /** Where the last landed save left each piece: a piece still there is never refused. */
  readonly baseObjects: readonly EditorObject[];
  readonly space: { readonly floorPlanOutline: readonly FloorPlanPoint[] } | null;
}

/** The pieces a save of this layout is refused for, standing outside the room, as the API judges them. */
export function piecesOutsideRoom(facts: OutsideRoomFacts): readonly EditorObject[] {
  if (facts.space === null || facts.space.floorPlanOutline.length < 3) return [];
  return refusedBySave(facts.objects, facts.baseObjects, facts.space.floorPlanOutline);
}

function asNamed(object: EditorObject): { readonly id: string; readonly label?: string; readonly catalogueItemId: string; readonly groupId: string | null; readonly x: number; readonly z: number } {
  return {
    id: object.id,
    catalogueItemId: object.assetDefinitionId,
    groupId: object.groupId,
    x: object.positionX,
    z: object.positionZ,
    ...(object.label === undefined ? {} : { label: object.label }),
  };
}

/**
 * The line for a save refused for these pieces, standing outside the room,
 * named as the planner names a piece ("Table 3", "A chair at Table 3"):
 * "Couldn't save — Table 3 stands outside the room's walls. Move it back
 * inside to save; your changes are held in this tab until then." Null for
 * none.
 */
export function outsideRoomLine(pieces: readonly EditorObject[], among: readonly EditorObject[]): string | null {
  if (pieces.length === 0) return null;
  const everyone = among.map(asNamed);
  const named = describePieces(pieces.map((piece) => heldNotePieceNamed(asNamed(piece), everyone)));
  const lead = `${named.charAt(0).toUpperCase()}${named.slice(1)}`;
  const one = pieces.length === 1;
  return `Couldn't save — ${lead} ${one ? "stands" : "stand"} outside the room's walls. `
    + `Move ${one ? "it" : "them"} back inside to save; your changes are held in this tab until then.`;
}

/**
 * The line for a save refused for a piece outside the room once no piece would
 * be refused now, until the next save lands: nothing is named, and trying again
 * would now save. It says that the next save can go, and that none of the
 * pieces would be refused, and no more. It does not say that the pieces are
 * back inside the room: a piece stored outside and left where it is stored is
 * not judged by a save, and one dragged to another place outside and then
 * undone is back where it is stored; each can still stand outside while the
 * next save goes.
 */
export const BACK_INSIDE_LINE = "The next save can go: no piece would be refused now for standing outside the room's walls. Your changes are held in this tab until they save: press Retry, or your next change will try again.";

/** A sentence ended once: the API's own sentences end in a full stop, and a line built on one must not add another. */
export function endedOnce(sentence: string): string {
  const trimmed = sentence.trimEnd();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}
