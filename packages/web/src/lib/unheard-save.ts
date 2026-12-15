import { ApiError } from "../api/client.js";
import type { EditorObject } from "../stores/editor-store.js";
import { sameObjectState } from "./layout-live/live-document.js";
import { matchSavedLayout, pairSavedPieces, sameSavedPiece } from "./saved-layout-content.js";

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
// the ids the server gave them. Taken in as someone else's work, each of them
// would stand twice, in the same place, and be saved twice.
//
// So a save that may have landed is remembered, piece by piece, until a newer
// copy of the server's settles it. Before that copy is taken in, the pieces
// the save placed are looked for among the copy's rows this planner was never
// told of. Found, the save landed: its answer is taken from the copy, as if it
// had come late, and the copy is then taken in over it by the usual rules.
// Not found, it did not land (a newer revision exists, so it never can), and
// its pieces are this planner's new work, as before.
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
  failed(save: UnheardSave, mayHaveLanded: boolean): void {
    if (!mayHaveLanded) this.#saves = this.#saves.filter((one) => one !== save);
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

/** The save that landed, as the copy shows it. */
export interface LandedSave {
  readonly save: UnheardSave;
  /** Each piece it placed that the copy holds as it was sent: local id to the id the server gave it. */
  readonly placed: ReadonlyMap<string, string>;
  /** Each piece it placed (local id) that the copy no longer holds as it was sent: someone changed or removed it since. */
  readonly changedSince: ReadonlySet<string>;
}

/**
 * Which of these saves, all sent against the revision held, the newer copy
 * shows landed; null for none.
 *
 * The copy one revision on holds the save that made it and nothing else, so
 * it is that save when it holds that document whole (matchSavedLayout). This
 * test, on its own, is for every planner, guests included: only the
 * planner's own document can meet it, or one identical to it.
 *
 * Further on, other people's saves stand between, and may have moved or
 * removed what the save placed. With `pieceByPiece`, its placed pieces are
 * looked for one to one (pairSavedPieces: two identical pieces are two) among
 * the rows the planner was never told of; one piece found means it landed,
 * for it is stored whole or not at all. One revision on, every placed piece
 * must be found and nothing else be new.
 *
 * At most one save can have landed. Each later save of a run usually holds
 * more: the one with the most pieces found is taken, and between equals the
 * one that placed fewest, so that a piece no copy shows is kept as new work
 * rather than taken for removed by someone else. A piece is never lost that
 * way; at worst one a colleague removed meanwhile comes back.
 */
export function findLandedSave(
  saves: readonly UnheardSave[],
  held: HeldDocument,
  copy: ServerCopy,
  isLocalId: (id: string) => boolean,
  pieceByPiece: boolean,
): LandedSave | null {
  if (copy.revision <= held.revision) return null;
  const candidates = saves.filter((save) => save.revision === held.revision);
  const next = copy.revision === held.revision + 1;
  if (next) {
    for (const save of [...candidates].reverse()) {
      const placed = matchSavedLayout(save.sent, copy.objects, isLocalId);
      if (placed !== null) return { save, placed, changedSince: new Set<string>() };
    }
  }
  if (!pieceByPiece) return null;
  const known = new Set(held.base.map((object) => object.id));
  let best: { readonly save: UnheardSave; readonly placed: ReadonlyMap<string, string>; readonly pieces: readonly EditorObject[] } | null = null;
  for (const save of candidates) {
    const pieces = save.sent.filter((object) => isLocalId(object.id));
    if (pieces.length === 0) continue;
    const sentIds = new Set(save.sent.map((object) => object.id));
    const newRows = copy.objects.filter((object) => !known.has(object.id) && !sentIds.has(object.id));
    const placed = pairSavedPieces(pieces, newRows);
    const landed = next ? placed.size === pieces.length && newRows.length === pieces.length : placed.size > 0;
    if (!landed) continue;
    if (best === null || placed.size > best.placed.size || (placed.size === best.placed.size && pieces.length < best.pieces.length)) {
      best = { save, placed, pieces };
    }
  }
  if (best === null) return null;
  const found = best.placed;
  return {
    save: best.save,
    placed: found,
    changedSince: new Set(best.pieces.filter((piece) => !found.has(piece.id)).map((piece) => piece.id)),
  };
}

/** The planner's document with the lost answer taken from the copy. */
export interface AnsweredDocument {
  /** The document now, pieces under the ids the server gave them. */
  readonly objects: readonly EditorObject[];
  /** What the server confirmed with that save, as far as the copy still shows it. */
  readonly base: readonly EditorObject[];
  /** Pieces the save placed that are taken out of the document: someone changed or removed them since, under ids the planner cannot name. */
  readonly dropped: readonly EditorObject[];
}

/**
 * The planner's document as the lost answer would have left it, before the
 * copy is taken in over it.
 *
 * Each piece the save placed takes the id the server gave it. Where the person
 * has not touched it since, it becomes the stored row itself, so nothing waits
 * to be saved for the server's rounding; where they have (moved, dressed), it
 * keeps what they did, which the next save sends as a change. A piece they
 * took away since stays away, and the next save removes its row.
 *
 * The confirmed document becomes what the save stored: the copy itself when it
 * is the next revision, and otherwise the document the save sent, with the
 * stored rows that are still as it sent them. Over that, the copy's later
 * changes by others take the pieces this person has not changed since, as
 * between any two planners.
 *
 * A placed piece the copy does not hold as it was sent was changed or removed
 * by someone since. Its row is not the planner's to name: it is taken out of
 * the document, and the copy brings the row in as it now stands, or not at
 * all. Kept, it would stand twice, or come back after its removal. What this
 * person did to it since the save is lost with it.
 */
export function answeredDocument(
  landed: LandedSave,
  document: readonly EditorObject[],
  held: HeldDocument,
  copy: ServerCopy,
  isLocalId: (id: string) => boolean,
): AnsweredDocument {
  const copyById = new Map(copy.objects.map((object) => [object.id, object]));
  const sentById = new Map(landed.save.sent.map((object) => [object.id, object]));
  const savedId = (id: string): string => landed.placed.get(id) ?? id;
  /** The stored row of a piece as the save sent it, if the copy still holds it so. */
  const storedAsSent = (sent: EditorObject): EditorObject | null => {
    const row = copyById.get(savedId(sent.id));
    return row !== undefined && sameSavedPiece(sent, row) ? row : null;
  };
  const base = copy.revision === held.revision + 1
    ? copy.objects
    : landed.save.sent.flatMap((sent) => {
      if (isLocalId(sent.id) && !landed.placed.has(sent.id)) return [];
      return [storedAsSent(sent) ?? { ...sent, id: savedId(sent.id) }];
    });
  const objects: EditorObject[] = [];
  const dropped: EditorObject[] = [];
  for (const piece of document) {
    if (landed.changedSince.has(piece.id)) {
      dropped.push(piece);
      continue;
    }
    const sent = sentById.get(piece.id);
    const stored = sent !== undefined && sameObjectState(piece, sent) ? storedAsSent(sent) : null;
    const id = savedId(piece.id);
    objects.push(stored ?? (id === piece.id ? piece : { ...piece, id }));
  }
  return { objects, base, dropped };
}
