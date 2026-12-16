import { ApiError } from "../api/client.js";
import type { RevisionConflict } from "../api/configuration-conflict.js";
import type { BatchObjectInput } from "../api/configurations.js";
import type { EditorObject } from "../stores/editor-store.js";
import { sameObjectState } from "./layout-live/live-document.js";
import { holdsDocument, sameSavedPiece } from "./saved-layout-content.js";

// ---------------------------------------------------------------------------
// A planner's own pieces, across a save whose answer never came.
//
// A layout's save is stored whole or not at all, against the revision it
// names. When its answer is lost (the connection drops as it comes back, a
// gateway gives up after the commit, the page is frozen as it hides), the
// planner cannot know whether it was stored. So nothing here guesses. Every
// piece the planner has not had answered goes with an identity the planner
// made for it the first time it was sent, the same every time after, and the
// API stores the piece under it (editor-store pieceIdentities). A newer copy
// of the layout that holds a row under that identity holds that piece; one
// that does not, does not, and the piece goes again under the same identity.
// No piece is ever compared with another to decide whether they are one.
//
// What the saves sent is kept too, while their answer may still be one that
// landed (UnheardSaves). A copy holding a piece minted on this page proves
// that a save carrying it landed, and when only one of them did, the copy is
// read as that save's answer would have left the planner (ownPiecesIn). When
// nothing proves it, two things are still taken from what was sent:
//  - a row a save left out may be gone by that save, so a person who puts it
//    back with Undo has it sent as new under its own id: the API stores it
//    again if it is gone, and rewrites it if not (removedBy);
//  - a row a newer copy holds exactly as one of the saves sent it is the
//    person's own state, so what they did since, a move put back included,
//    stays their change.
//
// What cannot be told apart remains, and comes back rather than go. When
// nothing in the copy proves which save landed:
//  - a piece the save placed, which a colleague removed before this planner
//    read again, is sent again;
//  - a row the save took away, which the person put back with Undo, is sent
//    again even if the save did not land and a colleague removed the row;
//  - a row the save moved, which a colleague moved again, goes back to where
//    the person put it, as before; a row a colleague left exactly as an
//    unlanded save had sent it keeps the person's later change.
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
  /** Every piece it sent, under its id or, for one not yet answered, its identity. */
  readonly sent: readonly EditorObject[];
  /** The rows of the confirmed document it left out, and so removed if it landed. */
  readonly removed: ReadonlySet<string>;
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
 * stays while the revision held is the one it was sent against. Once the
 * planner holds a later revision, none of them can land any more.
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

  /** A save was answered: every one sent before it is settled. */
  forget(): void {
    this.#saves = [];
  }

  /** Those that can still have landed: sent in this session, against the revision held now. */
  heldAt(session: number, configId: string | null, revision: number | null): readonly UnheardSave[] {
    this.#saves = this.#saves.filter((one) => one.session === session && one.configId === configId && one.revision === revision);
    return this.#saves;
  }
}

/**
 * What a save sends, as an UnheardSave keeps it: each piece of the document
 * under the id it goes by in the batch (its own, or its identity), and the
 * rows of the confirmed document it leaves out.
 */
export function asSent(
  objects: readonly EditorObject[],
  batch: readonly BatchObjectInput[],
  confirmed: readonly EditorObject[],
): Pick<UnheardSave, "sent" | "removed"> {
  const sent = objects.map((piece, index) => {
    const id = batch[index]?.id ?? batch[index]?.newId ?? piece.id;
    return id === piece.id ? piece : { ...piece, id };
  });
  const going = new Set(sent.map((piece) => piece.id));
  return { sent, removed: new Set(confirmed.map((piece) => piece.id).filter((id) => !going.has(id))) };
}

/** The rows any of these saves left out: each may be gone by it. */
export function removedBy(saves: readonly UnheardSave[]): ReadonlySet<string> {
  return new Set(saves.flatMap((save) => [...save.removed]));
}

/**
 * A document with each piece under the id a save sends it by: its own, or for
 * one not yet answered its identity. Null when a piece has neither, as one
 * never sent: no copy of the server's can hold it.
 */
export function underSentIds(
  objects: readonly EditorObject[],
  sentId: (id: string) => string | null,
): readonly EditorObject[] | null {
  const keyed: EditorObject[] = [];
  for (const piece of objects) {
    const id = sentId(piece.id);
    if (id === null) return null;
    keyed.push(id === piece.id ? piece : { ...piece, id });
  }
  return keyed;
}

/**
 * The save, of those that may have landed, whose document a newer copy is and
 * nothing else: every piece it sent is there under the id it was sent by, as
 * it was sent, and no other row is (lib/saved-layout-content holdsDocument).
 * That copy is this planner's own save, its answer lost, so nobody need choose
 * a version. The latest is looked at first. Null when the copy is not one.
 */
export function ownSaveIn(copy: readonly EditorObject[], saves: readonly UnheardSave[]): UnheardSave | null {
  for (const save of [...saves].reverse()) {
    if (holdsDocument(copy, save.sent)) return save;
  }
  return null;
}

/** What a newer copy says of the planner's own pieces (ownPiecesIn). */
export interface OwnPieces {
  /** Local id to the id the piece goes by from now on. */
  readonly renames: ReadonlyMap<string, string>;
  readonly objects: readonly EditorObject[];
  readonly base: readonly EditorObject[];
  readonly changed: boolean;
}

/**
 * The save, of those that may have landed, that a copy proves did: it holds a
 * piece made on this page (`proof`, identities minted here) that this save
 * carried, and of these saves only this one carried all of them. Only one save
 * against a revision can land, and only this page's saves carry what it made.
 * Null when the copy proves nothing, or not which.
 */
function provenSave(proof: readonly string[], saves: readonly UnheardSave[]): UnheardSave | null {
  if (proof.length === 0) return null;
  const carrying = saves.filter((save) => proof.every((identity) => save.sent.some((piece) => piece.id === identity)));
  return carrying.length === 1 ? carrying[0] ?? null : null;
}

/**
 * A newer copy of the layout, read for the planner's own pieces before it is
 * taken in, as the lost answer of a save would have told them. `identities`
 * holds every piece sent and not yet answered (local id to identity), on the
 * document or taken away since; `madeHere` says which identities this page
 * minted, so that the copy holding one proves a save of this page's landed.
 *
 * - A piece whose identity the copy holds is that row: it takes the row's id.
 * - When the copy proves which save landed (provenSave), the confirmed
 *   document is as that save's answer would have left it: what it sent is
 *   confirmed, what it left out is gone, and a piece it placed that the copy
 *   no longer holds was removed by someone else, which taking the copy in then
 *   says as for any removal. What the person did since is their change.
 * - Otherwise each own row is read alone: a row new to the confirmed document
 *   joins it; a piece made here that the copy holds, still as every one of the
 *   saves sent it, is the row itself, whatever was done to the row since; a
 *   row the copy holds exactly as one of the saves sent it becomes its
 *   confirmed state, so a change made since stays theirs, a move put back
 *   included.
 * - A piece put back as new under its own id, whose row the copy no longer
 *   holds though no save that may have landed removed it, is that row again:
 *   someone else removed it.
 *
 * Nothing else changes, and no piece is compared with another.
 */
export function ownPiecesIn(
  copy: readonly EditorObject[],
  held: { readonly objects: readonly EditorObject[]; readonly baseObjects: readonly EditorObject[] },
  identities: ReadonlyMap<string, string>,
  saves: readonly UnheardSave[],
  madeHere: (identity: string) => boolean,
): OwnPieces {
  const rows = new Map(copy.map((row) => [row.id, row]));
  const confirmed = new Set(held.baseObjects.map((piece) => piece.id));
  const proof = [...identities.values()].filter((identity) => madeHere(identity) && rows.has(identity));
  const landed = provenSave(proof, saves);
  const landedSent = new Map((landed?.sent ?? []).map((piece) => [piece.id, piece]));
  const mayBeGone = landed === null ? removedBy(saves) : landed.removed;
  const renames = new Map<string, string>();
  for (const [localId, identity] of identities) {
    if (rows.has(identity) || landedSent.has(identity) || (confirmed.has(identity) && !mayBeGone.has(identity))) {
      renames.set(localId, identity);
    }
  }
  const sentStates = new Map<string, EditorObject[]>();
  for (const save of saves) {
    for (const piece of save.sent) sentStates.set(piece.id, [...(sentStates.get(piece.id) ?? []), piece]);
  }
  /** The stored row for a state that was sent, where the row is that state as stored. */
  const asStored = (sent: EditorObject): EditorObject => {
    const row = rows.get(sent.id);
    return row !== undefined && sameSavedPiece(sent, row) ? row : sent;
  };
  let changed = renames.size > 0;
  let base: readonly EditorObject[];
  if (landed !== null) {
    const kept = held.baseObjects.filter((piece) => !landed.removed.has(piece.id)).map((piece) => landedSent.get(piece.id) ?? piece);
    const placed = landed.sent.filter((piece) => !confirmed.has(piece.id));
    base = [...kept, ...placed].map(asStored);
    changed = true;
  } else {
    const joining = [...identities.values()].flatMap((identity) => {
      const row = rows.get(identity);
      return row === undefined || confirmed.has(identity) ? [] : [row];
    });
    base = [...held.baseObjects, ...joining].map((piece) => {
      const row = rows.get(piece.id);
      if (row === undefined || row === piece || sameObjectState(piece, row)) return piece;
      if (!(sentStates.get(piece.id) ?? []).some((sent) => sameSavedPiece(sent, row))) return piece;
      changed = true;
      return row;
    });
    if (joining.length > 0) changed = true;
  }
  const objects = held.objects.map((piece) => {
    const id = renames.get(piece.id) ?? piece.id;
    const row = rows.get(id);
    if (row !== undefined && !sameObjectState(piece, row)) {
      const states = sentStates.get(id) ?? [];
      const untouchedSince = landed === null && madeHere(id) && states.length > 0 && states.every((sent) => sameObjectState(sent, piece));
      if (untouchedSince || states.some((sent) => sameObjectState(sent, piece) && sameSavedPiece(sent, row))) {
        changed = true;
        return row;
      }
    }
    return id === piece.id ? piece : { ...piece, id };
  });
  return changed
    ? { renames, objects, base, changed }
    : { renames, objects: held.objects, base: held.baseObjects, changed };
}
