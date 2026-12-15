import { ApiError } from "../api/client.js";
import type { RevisionConflict } from "../api/configuration-conflict.js";
import type { EditorObject } from "../stores/editor-store.js";
import { sameObjectState } from "./layout-live/live-document.js";
import { matchSavedLayout, pairOneToOne, samePlacedKind, sameSavedPiece } from "./saved-layout-content.js";

// ---------------------------------------------------------------------------
// A save whose answer never came.
//
// The layout's save is stored whole or not at all, and only against the
// revision it names: if it landed, it made the very next revision, and no
// other save sent against the same revision can have landed as well. When its
// answer is lost (the connection drops as the answer comes back, a gateway
// gives up after the commit, the page is frozen as it hides), the planner
// still holds every piece the save placed under a local id, at the old
// revision. The next newer copy of the server's holds the same pieces under
// the ids the server gave them. Taken in as someone else's work, each would
// stand twice on its spot, looking like one, and every count would be wrong.
//
// So a save that may have landed is remembered, piece by piece, until a newer
// copy of the server's settles it, and is looked for in that copy before the
// copy is taken in:
//
// - The very next revision is the save when it holds the save's document
//   whole. Its answer is then taken from the copy, as if it had come late.
// - Otherwise each piece the remembered saves placed is looked for alone,
//   among the copy's rows the planner was never told of, one to one: first as
//   one of the saves sent it, then by kind and place alone (the same item at
//   the place, turn and scale it was sent with). Found, it is that row: it
//   takes its id, and the row is its confirmed state. Nothing else follows
//   from it: every other piece stays the person's unsaved work, and the
//   confirmed state of every other piece stays what it was. So nothing the
//   person did is lost or changed. Two pieces of one kind on one spot are
//   never meant, whoever placed them, so a colleague's piece there is taken
//   for the person's: one stands, with both people's dressing.
//
// What cannot be told apart, and so remains: the save landed and, before this
// planner read again, a colleague moved one of its pieces (then one stands at
// each place) or removed it (then it comes back).
// ---------------------------------------------------------------------------

/**
 * Whether a save that failed this way may have been stored all the same. A
 * refusal (any 4xx but 408) is answered before anything is written. No answer
 * at all, a timeout, a server or gateway failure (a gateway can give up after
 * the commit) and an answer this page cannot read can each follow a save that
 * was stored.
 */
export function saveMayHaveLanded(failure: unknown): boolean {
  if (!(failure instanceof ApiError)) return true;
  if (failure.status === 408) return true;
  return failure.status < 400 || failure.status >= 500;
}

/** A save sent and not yet answered, or answered with a failure that may have followed its commit. */
export interface UnheardSave {
  /** The editing session it was sent in (a reload or another layout is another). */
  readonly session: number;
  readonly configId: string;
  /** The revision it was sent against. If it landed, it made the next one. */
  readonly revision: number;
  /** The document it sent, the pieces it placed under their local ids. */
  readonly sent: readonly EditorObject[];
}

/**
 * A refusal of a save that may still be that very save stored: a browser can
 * send a request again by itself when a kept-open connection closes without an
 * answer, and the second copy then meets the first. It is refused for a newer
 * revision, the very one the first made, by this person or by nobody named.
 * Every other refusal was answered before anything was stored.
 */
export function sentTwice(conflict: RevisionConflict, save: UnheardSave | null, personId: string | null): boolean {
  if (save === null || conflict.currentRevision !== save.revision + 1) return false;
  return conflict.changedBy === null || (personId !== null && conflict.changedBy.userId === personId);
}

/**
 * The open layout's saves whose answer has not come. A save is entered as it
 * goes and leaves when it is answered or refused; one that may have landed
 * stays until a newer copy of the server's settles it, or until the revision
 * held moves on by another way (a later save answered, "Keep mine"), which
 * settles it too: none of them can land after that.
 */
export class UnheardSaves {
  #saves: readonly UnheardSave[] = [];

  /** A save is going: kept until its answer comes. */
  sending(save: UnheardSave): UnheardSave {
    this.#saves = [...this.#saves.filter((one) => one.session === save.session && one.configId === save.configId), save];
    return save;
  }

  /** Its answer was a failure: forgotten unless the save may have landed. */
  failed(save: UnheardSave | null, mayHaveLanded: boolean): void {
    if (save !== null && !mayHaveLanded) this.#saves = this.#saves.filter((one) => one !== save);
  }

  /** Every one is settled. */
  forget(): void {
    this.#saves = [];
  }

  /** Those that can still have landed: sent in this session, against the revision held now. */
  heldAt(session: number, configId: string, revision: number): readonly UnheardSave[] {
    this.#saves = this.#saves.filter((one) => one.session === session && one.configId === configId && one.revision === revision);
    return this.#saves;
  }
}

/** A newer copy of the server's, as the editor holds documents. */
export interface ServerCopy {
  readonly revision: number;
  readonly objects: readonly EditorObject[];
}

/** What the planner held when the copy came: its revision and the document the server last confirmed. */
export interface HeldDocument {
  readonly revision: number;
  readonly base: readonly EditorObject[];
}

/** A save the next revision holds whole. */
export interface SavedWhole {
  readonly save: UnheardSave;
  /** Each piece it placed: local id to the id the server gave it. */
  readonly placed: ReadonlyMap<string, string>;
}

/**
 * The save, of those sent against the revision held, that the copy one
 * revision on is: the copy holds its document whole (matchSavedLayout), and
 * so nothing but it. The latest is looked at first. Null when none is, or the
 * copy is not the next revision. This is for every planner, guests included.
 */
export function savedWhole(
  saves: readonly UnheardSave[],
  held: HeldDocument,
  copy: ServerCopy,
  isLocalId: (id: string) => boolean,
): SavedWhole | null {
  if (copy.revision !== held.revision + 1) return null;
  for (const save of [...saves].reverse()) {
    if (save.revision !== held.revision) continue;
    const placed = matchSavedLayout(save.sent, copy.objects, isLocalId);
    if (placed !== null) return { save, placed };
  }
  return null;
}

/** A piece a remembered save placed, found in the copy. */
export interface FoundPiece {
  /** The row it is. */
  readonly row: EditorObject;
  /** Found as one of the saves sent it; otherwise by kind and place alone. */
  readonly asSent: boolean;
}

/**
 * Each piece the saves sent against the revision held placed, found alone in
 * the copy: local id to the row it is. Looked for among the rows the planner
 * was never told of (not in its confirmed document, and not sent by any of the
 * saves under their own ids), one to one, in any state one of the saves sent:
 * first as it was sent, dressing and all; then, of those left, by kind and
 * place alone, for a row someone dressed since (a cloth, a setting, a label, a
 * note). Two identical pieces are two, and find two rows or one.
 */
export function findPlacedPieces(
  saves: readonly UnheardSave[],
  held: HeldDocument,
  copy: ServerCopy,
  isLocalId: (id: string) => boolean,
): ReadonlyMap<string, FoundPiece> {
  const sentStates = new Map<string, EditorObject[]>();
  const sentIds = new Set<string>();
  for (const save of saves) {
    if (save.revision !== held.revision) continue;
    for (const piece of save.sent) {
      if (!isLocalId(piece.id)) {
        sentIds.add(piece.id);
        continue;
      }
      sentStates.set(piece.id, [...(sentStates.get(piece.id) ?? []), piece]);
    }
  }
  const known = new Set(held.base.map((object) => object.id));
  let rows = copy.objects.filter((object) => !known.has(object.id) && !sentIds.has(object.id));
  let pieces = [...sentStates.keys()];
  const found = new Map<string, FoundPiece>();
  const pass = (fits: (sent: EditorObject, row: EditorObject) => boolean, asSent: boolean): void => {
    const pairs = pairOneToOne(pieces.length, rows.length, (piece, row) => {
      const candidate = rows[row];
      return candidate !== undefined && (sentStates.get(pieces[piece] ?? "") ?? []).some((sent) => fits(sent, candidate));
    });
    const taken = new Set<number>();
    for (const [piece, row] of pairs) {
      const id = pieces[piece];
      const candidate = rows[row];
      if (id === undefined || candidate === undefined) continue;
      found.set(id, { row: candidate, asSent });
      taken.add(row);
    }
    pieces = pieces.filter((id) => !found.has(id));
    rows = rows.filter((_, row) => !taken.has(row));
  };
  pass(sameSavedPiece, true);
  pass(samePlacedKind, false);
  return found;
}

/** Notes on one piece from two people: both kept, the stored one first, since either can be what matters (an allergy). */
function bothNotes(stored: string, own: string): string {
  if (own === "" || own === stored) return stored;
  if (stored === "") return own;
  return `${stored}\n${own}`;
}

/**
 * A piece found by kind and place, as its row and the person's own piece
 * together, as for any piece two people changed: the person's place if they
 * moved it since (else the stored one), and every dressing they gave it; what
 * only the row has (a cloth, a setting, a centrepiece, a chair style, a group,
 * a label) besides, and both notes.
 */
export function dressedTogether(row: EditorObject, own: EditorObject): EditorObject {
  const place = samePlacedKind(own, row) ? row : own;
  const label = (own.label ?? "").trim() !== "" ? own.label : row.label;
  return {
    id: row.id,
    assetDefinitionId: own.assetDefinitionId,
    positionX: place.positionX,
    positionY: place.positionY,
    positionZ: place.positionZ,
    rotationX: place.rotationX,
    rotationY: place.rotationY,
    rotationZ: place.rotationZ,
    scale: place.scale,
    sortOrder: own.sortOrder,
    clothed: own.clothed || row.clothed,
    clothStyle: own.clothed ? own.clothStyle : row.clothStyle,
    tableSetting: own.tableSetting ?? row.tableSetting,
    chairStyle: own.chairStyle ?? row.chairStyle,
    centerpiece: own.centerpiece ?? row.centerpiece,
    groupId: own.groupId ?? row.groupId,
    notes: bothNotes(row.notes, own.notes),
    ...(label === undefined || label.trim() === "" ? {} : { label }),
    ...(row.noteHeld === true ? { noteHeld: true } : {}),
  };
}

/** The planner's document and confirmed document with an unheard save's answer taken from the copy. */
export interface AnsweredDocument {
  readonly objects: readonly EditorObject[];
  readonly base: readonly EditorObject[];
}

/**
 * The planner's document as the lost answer of a save the next revision holds
 * whole would have left it, before the copy is taken in over it: the copy is
 * the confirmed document. Each piece the save sent takes the id the server
 * gave it; where the person has not touched it since, it becomes the stored
 * row itself, so nothing waits to be saved for the server's rounding; where
 * they have (moved, dressed), it keeps what they did, which the next save
 * sends as a change. A piece they took away since stays away, and the next
 * save removes its row.
 */
export function answeredDocument(
  whole: SavedWhole,
  document: readonly EditorObject[],
  copy: ServerCopy,
): AnsweredDocument {
  const copyById = new Map(copy.objects.map((object) => [object.id, object]));
  const sentById = new Map(whole.save.sent.map((object) => [object.id, object]));
  const objects = document.map((piece) => {
    const id = whole.placed.get(piece.id) ?? piece.id;
    const sent = sentById.get(piece.id);
    const row = copyById.get(id);
    if (sent !== undefined && row !== undefined && sameObjectState(piece, sent) && sameSavedPiece(sent, row)) return row;
    return id === piece.id ? piece : { ...piece, id };
  });
  return { objects, base: copy.objects };
}

/**
 * The planner's document and confirmed document with the pieces found alone
 * (findPlacedPieces): each takes its row's id, and the row joins the confirmed
 * document. A piece found as sent that the person has not changed since is
 * the row itself; one they changed keeps their change, on that row. A piece
 * found by kind and place has the row's dressing and theirs together
 * (dressedTogether). One they took away since stays away, and the next save
 * removes the row. Nothing else changes.
 */
export function withFoundPieces(
  document: readonly EditorObject[],
  base: readonly EditorObject[],
  found: ReadonlyMap<string, FoundPiece>,
): AnsweredDocument {
  const objects = document.map((piece) => {
    const isFound = found.get(piece.id);
    if (isFound === undefined) return piece;
    if (!isFound.asSent) return dressedTogether(isFound.row, piece);
    return sameSavedPiece(piece, isFound.row) ? isFound.row : { ...piece, id: isFound.row.id };
  });
  return { objects, base: [...base, ...[...found.values()].map((piece) => piece.row)] };
}
