import { ApiError } from "../api/client.js";
import type { RevisionConflict } from "../api/configuration-conflict.js";
import type { BatchObjectInput } from "../api/configurations.js";
import type { EditorObject } from "../stores/editor-store.js";
import { sameObjectState } from "./layout-live/live-document.js";
import { nameBasedUuid } from "./name-based-uuid.js";
import { holdsDocument, sameSavedField, sameSavedPiece, type SavedField } from "./saved-layout-content.js";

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
// No piece is ever compared with another to decide whether they are one. An
// identity another layout has as a row refuses the save whole, so nothing is
// ever stored under an id this planner did not send: those pieces take new
// identities and the save goes again (identitiesTaken). Each new one is made
// from the one refused and the layout, the same on every page of every
// release (replacementIdentity), so two people who bring one removed piece
// back store it once; a copy that holds a piece's replacement and not its
// identity holds that piece, sent first by another page (replacedIn).
//
// What the saves sent is kept too, while their answer may still be one that
// landed (UnheardSaves). A copy holding a piece minted on this page and not
// yet answered proves that a save carrying it landed (a row already answered
// proves nothing: everyone's copies hold it), and when only one of them did,
// the copy is read as that save's answer would have left the planner
// (ownPiecesIn). Reading a copy so changes only what the planner holds as
// confirmed, and the ids its pieces go by: the person's document is left as
// they have it, also while they are asked which version to keep. A row whose
// note is kept from this browser is never read as anything a save sent. When
// nothing proves which save landed, two things are still taken from what was
// sent:
//  - a row a save left out may be gone by that save, so a person who puts it
//    back with Undo has it sent as new under its own id: the API stores it
//    again if it is gone, and rewrites it if not (removedBy);
//  - a row a newer copy holds exactly as one of the saves sent it is the
//    person's own state, so what they did since, a move put back included,
//    stays their change.
//
// A table keeps its id when somebody puts it back, so the id cannot say that it
// was ever gone. The put-back says it: wherever a planner that gives each table
// put back a new id would give one, the save stores the table with a fresh mark
// (EditorObject.putBackAs; PutBack). A newer copy that holds a table under a
// mark this page neither confirmed nor made holds one that somebody put back
// since: a removal of it still waiting here was made without knowing that, and
// is given up, and so is this page's own put-back of it when nothing else was
// done to the table and it came back with no unsaved work of its person's
// (ownPiecesIn). A table with no mark, or a known one, goes by the rules above
// alone, but for one: two or more revisions on from the saves that carried a
// removal, a table somebody has changed since stands, as a page of the
// previous release may have stored their put-back of it without its mark.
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

/** The API's refusal of a save with a new piece whose identity is another layout's row. */
const IDENTITY_TAKEN_CODE = "PIECE_IDENTITY_TAKEN";

/**
 * The identities this failure says are rows of other layouts, so that nothing
 * of the save was stored; null for any other failure. It happens to a piece
 * put back by Undo under the id it had, once another layout has that id.
 */
export function identitiesTaken(failure: unknown): readonly string[] | null {
  if (!(failure instanceof ApiError) || failure.code !== IDENTITY_TAKEN_CODE) return null;
  const details: unknown = failure.details;
  if (typeof details !== "object" || details === null || !("identities" in details) || !Array.isArray(details.identities)) return null;
  const named: readonly unknown[] = details.identities;
  return named.filter((one): one is string => typeof one === "string");
}

/**
 * The namespace of replacement identities: the name-based UUID of
 * "piece-identity-replacement" in the catalogue's namespace. It never changes:
 * pages of every release must arrive at the same replacement.
 */
const REPLACEMENT_NAMESPACE = "2f30b051-8677-551c-b438-5b19938f8e87";

/** How many refusals in a row one save answers with replacements before it takes a random identity. */
export const DERIVED_REPLACEMENTS = 2;

/**
 * The identity a piece goes by in this layout once this one is refused as
 * another layout's row: a name-based UUID of the layout and the refused
 * identity, so every page of the layout, of any release, arrives at the same
 * one and the API stores the piece once, however many people bring it back
 * (packages/api lib/placed-object-batch ownIdentities). Two layouts that each
 * had one identity refused arrive at two. SHA-1 spreads honest identities as
 * well as random ones. Anyone who can read a layout (a guest plan's link is
 * enough) knows its rows' ids and can work the replacements out: by storing a
 * deleted row's id and both its replacements in a layout of their own, they
 * delay a save by DERIVED_REPLACEMENTS refusals and make the pages take random
 * identities, so two people who bring that table back store it twice. They
 * can never stop a save (editor-store identitiesGivenUp).
 */
export function replacementIdentity(refused: string, configId: string): string {
  return nameBasedUuid(REPLACEMENT_NAMESPACE, `${configId.toLowerCase()}:${refused.toLowerCase()}`);
}

/** The replacements an identity can come to, in order: its own, then that one's, DERIVED_REPLACEMENTS in all. */
export function replacementsOf(identity: string, configId: string): readonly string[] {
  const chain: string[] = [];
  let current = identity;
  for (let step = 0; step < DERIVED_REPLACEMENTS; step += 1) {
    current = replacementIdentity(current, configId);
    chain.push(current);
  }
  return chain;
}

/**
 * The pieces whose identity a newer copy does not hold but whose replacement
 * it does: another page of this layout had the identity refused and sent the
 * same piece again under its replacement, so this page's would be refused too.
 * Local id to the replacement each goes by from now on; read before the copy
 * is (ownPiecesIn), so the piece is that row and never stands beside it.
 */
export function replacedIn(
  copy: readonly EditorObject[],
  identities: ReadonlyMap<string, string>,
  configId: string,
): ReadonlyMap<string, string> {
  const rows = new Set(copy.map((row) => row.id));
  const replaced = new Map<string, string>();
  for (const [localId, identity] of identities) {
    if (rows.has(identity)) continue;
    const row = replacementsOf(identity, configId).find((id) => rows.has(id));
    if (row !== undefined) replaced.set(localId, row);
  }
  return replaced;
}

/** A table put back on this page, whose mark no save of the page's has been told is stored (editor-store putBackMarks). */
export interface PutBack {
  /** What the table is stored with, so that a removal made without knowing of this put-back gives way to it. */
  readonly mark: string;
  /** The table just as it came back: while it stands so, its person has done nothing else to it. Null where they have, or chose it whole. */
  readonly untouched: EditorObject | null;
  /** What it came back with otherwise than this page last knew it stored: their work from before they took it away, which no save is known to have stored. */
  readonly unsaved: readonly SavedField[];
}

/** A save sent and not yet answered, or answered with a failure that may have followed its commit. */
export interface UnheardSave {
  /** The editing session it was sent in (a reload or another layout is another). */
  readonly session: number;
  readonly configId: string;
  /** The revision it was sent against. If it landed, it made the next one. */
  readonly revision: number;
  /** Every piece it sent, under its id or, for one not yet answered, its identity, with the mark it was sent with. */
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
    const putBackAs = batch[index]?.metadata?.putBackAs;
    return id === piece.id && putBackAs === piece.putBackAs ? piece : { ...piece, id, putBackAs };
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
 * it was sent, and no other row is (lib/saved-layout-content holdsDocument),
 * each under the mark it was sent with: a table that somebody has put back
 * since, just as it was, is not this save's. That copy is this planner's own save, its answer lost, so nobody need choose
 * a version. The latest is looked at first. Null when the copy is not one.
 */
export function ownSaveIn(copy: readonly EditorObject[], saves: readonly UnheardSave[]): UnheardSave | null {
  const marks = new Map(copy.map((row) => [row.id, row.putBackAs]));
  for (const save of [...saves].reverse()) {
    if (holdsDocument(copy, save.sent) && save.sent.every((piece) => marks.get(piece.id) === piece.putBackAs)) return save;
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
  /** Rows taken away here that somebody has put back since, as their marks in the copy say: the person gives those removals up. */
  readonly givenUp: ReadonlySet<string>;
}

/**
 * The save, of those that may have landed, that a copy proves did: it holds a
 * piece made on this page (`proof`, identities minted here) that this save
 * carried, and of these saves only this one carried all of them. Only one save
 * against a revision can land, and only this page's saves carry what it made.
 * Null when the copy proves nothing, or not which.
 */
function provenSave(proof: readonly string[], saves: readonly UnheardSave[]): UnheardSave | null {
  const carrying = carryingAll(proof, saves);
  return carrying.length === 1 ? carrying[0] ?? null : null;
}

/** The saves that carried everything a copy proves one of them stored: one of these landed. None when it proves nothing. */
function carryingAll(proof: readonly string[], saves: readonly UnheardSave[]): readonly UnheardSave[] {
  return proof.length === 0 ? [] : saves.filter((save) => proof.every((identity) => save.sent.some((piece) => piece.id === identity)));
}

/**
 * A newer copy of the layout, read for the planner's own pieces before it is
 * taken in, as the lost answer of a save would have told them. `identities`
 * holds every piece sent and not yet answered (local id to identity), on the
 * document or taken away since; `madeHere` says which identities this page
 * minted for pieces not yet answered, so that the copy holding one proves a
 * save of this page's landed. `broughtBackHere` says which are rows this page
 * brought back under their own ids: never proof, as such a row was in
 * everyone's copies once, but read as a piece made here is read alone.
 *
 * Only the confirmed document is read anew: the person's document keeps
 * every piece as they have it, under the id it goes by from now on, so
 * nothing changes on screen, and taking the copy in afterwards brings a
 * colleague's change by the usual rule (what the person did not change since
 * the confirmed state is the copy's).
 *
 * - A piece whose identity the copy holds is that row: it takes the row's id.
 * - When the copy proves which save landed (provenSave), the confirmed
 *   document is as that save's answer would have left it: what it sent is
 *   confirmed, what it left out is gone, and a piece it placed that the copy
 *   no longer holds was removed by someone else.
 * - Otherwise each own row is read alone. A piece made here, or brought back
 *   here, that every one of the saves sent as the person has it now was last
 *   confirmed as sent, so a colleague's later change to it stays; any other
 *   row new to the confirmed document joins it as the copy holds it.
 *   A known row the copy holds exactly as one of the saves sent it becomes its
 *   confirmed state, so a change made since stays theirs, a move put back
 *   included.
 * - A piece put back as new under its own id, whose row the copy no longer
 *   holds though no save that may have landed removed it, is that row again:
 *   someone else removed it.
 * - An identity whose piece is no longer in the person's document, not made
 *   here and sent by none of the saves, is read for nothing: the row the copy
 *   holds under it arrives as a colleague's, never as the person's own.
 * - A table this page put back and did nothing else to (`putBacks`) gives way
 *   to one somebody else put back or changed since: it is confirmed as the
 *   person has it, so taking the copy in takes the copy's. One they changed
 *   since is the later save's, as for any piece. So is one that came back with
 *   work of theirs, done before they took it away, that would go with it: the
 *   copy lacks it, and no save is known to have stored it.
 * - `merging`: the copy is being taken in with nobody asked. Then a table taken
 *   away here that the copy holds under a mark this page does not know stands
 *   as the copy has it, and the person gives the removal up. So does one the
 *   copy holds otherwise than this page last confirmed or sent it, two or more
 *   revisions on from every save that carried the removal. Asked, they choose
 *   for themselves.
 * - The confirmed document keeps the marks this page knew: what the copy says
 *   of a put-back is learned only as the copy is taken in.
 *
 * A row whose note this browser is not shown is never taken for one a save
 * sent: what it holds is not known here. No piece is compared with another.
 */
export function ownPiecesIn(
  copy: readonly EditorObject[],
  held: { readonly objects: readonly EditorObject[]; readonly baseObjects: readonly EditorObject[] },
  identities: ReadonlyMap<string, string>,
  saves: readonly UnheardSave[],
  madeHere: (identity: string) => boolean,
  broughtBackHere: (identity: string) => boolean = () => false,
  copyRevision?: number,
  putBacks: ReadonlyMap<string, PutBack> = new Map(),
  merging = false,
): OwnPieces {
  const rows = new Map(copy.map((row) => [row.id, row]));
  const confirmed = new Map(held.baseObjects.map((piece) => [piece.id, piece]));
  const marksKnown = new Set([
    ...held.baseObjects.map((piece) => `${piece.id} ${piece.putBackAs ?? ""}`),
    ...[...putBacks].map(([pieceId, { mark }]) => `${identities.get(pieceId) ?? pieceId} ${mark}`),
  ]);
  /** Whether somebody put this row back since: it stands under a mark this page neither confirmed nor made. */
  const putBackSince = (row: EditorObject): boolean => row.putBackAs !== undefined && !marksKnown.has(`${row.id} ${row.putBackAs}`);
  // A row the confirmed document already holds was answered: it proves nothing of the saves now out.
  const proof = [...identities.values()].filter((identity) => madeHere(identity) && rows.has(identity) && !confirmed.has(identity));
  const landed = provenSave(proof, saves);
  const landedSent = new Map((landed?.sent ?? []).map((piece) => [piece.id, piece]));
  const mayBeGone = landed === null ? removedBy(saves) : landed.removed;
  const sentStates = new Map<string, EditorObject[]>();
  for (const save of saves) {
    for (const piece of save.sent) sentStates.set(piece.id, [...(sentStates.get(piece.id) ?? []), piece]);
  }
  // An entry whose piece the person no longer has, which this page did not make
  // and no save that may have landed sent (a row a step back returned, which the
  // step forward took away again before any save), says nothing of the copy: a
  // row under its identity is someone else's, and arrives as theirs. The entry
  // stays, so a later step back that returns the piece lands on that row.
  const inDocument = new Set(held.objects.map((piece) => piece.id));
  const speaksFor = (localId: string, identity: string): boolean =>
    inDocument.has(localId) || madeHere(identity) || sentStates.has(identity);
  const renames = new Map<string, string>();
  for (const [localId, identity] of identities) {
    if (!speaksFor(localId, identity)) continue;
    if (rows.has(identity) || landedSent.has(identity) || (confirmed.has(identity) && !mayBeGone.has(identity))) {
      renames.set(localId, identity);
    }
  }
  /** The row, where it is this state that was sent as stored; else the state itself. */
  const asStored = (sent: EditorObject): EditorObject => {
    const row = rows.get(sent.id);
    return row !== undefined && row.noteHeld !== true && sameSavedPiece(sent, row) ? row : sent;
  };
  const objects = held.objects.map((piece) => {
    const id = renames.get(piece.id);
    return id === undefined ? piece : { ...piece, id };
  });
  const now = new Map(objects.map((piece) => [piece.id, piece]));
  let base: readonly EditorObject[];
  if (landed !== null) {
    const kept = held.baseObjects.filter((piece) => !landed.removed.has(piece.id)).map((piece) => landedSent.get(piece.id) ?? piece);
    const placed = landed.sent.filter((piece) => !confirmed.has(piece.id));
    base = [...kept, ...placed].map(asStored);
  } else {
    const joining = [...identities].flatMap(([localId, identity]) => {
      const row = rows.get(identity);
      if (row === undefined || confirmed.has(identity) || !speaksFor(localId, identity)) return [];
      const mine = now.get(identity);
      const states = sentStates.get(identity) ?? [];
      // One revision on and put back by somebody else: none of these saves landed, and what they sent is the person's later change.
      const noneLanded = putBackSince(row) && saves.every((save) => copyRevision === save.revision + 1);
      const untouchedSince = mine !== undefined && (madeHere(identity) || broughtBackHere(identity)) && states.length > 0
        && !noneLanded && states.every((sent) => sameObjectState(sent, mine));
      return [untouchedSince ? asStored(states[0] ?? row) : row];
    });
    base = [...held.baseObjects, ...joining].map((piece) => {
      const row = rows.get(piece.id);
      if (row === undefined || row === piece || row.noteHeld === true || sameObjectState(piece, row)) return piece;
      return (sentStates.get(piece.id) ?? []).some((sent) => sameSavedPiece(sent, row)) ? row : piece;
    });
  }
  /**
   * Whether work the table came back with goes for good if the copy's row is taken: it is not on the row, and no save is
   * known to have stored it. One is where the copy holds the table under a mark, and every save sent under that mark had
   * the work: any one of them may be the one that landed. Or where the copy proves that one of these saves landed and
   * each that may have carried the work. One that took the table away did not land while the row stands by nobody's
   * put-back.
   */
  const losesWork = (row: EditorObject, { mark, untouched, unsaved }: PutBack): boolean => {
    if (untouched === null) return false;
    const underMark = (sentStates.get(row.id) ?? []).filter((sent) => row.putBackAs === mark && sent.putBackAs === mark);
    const landedAs = carryingAll(proof, saves).filter((save) => putBackSince(row) || !save.removed.has(row.id))
      .map((save) => save.sent.find((sent) => sent.id === row.id));
    return unsaved.some((field) => {
      const has = (state: EditorObject | undefined): boolean => state !== undefined && sameSavedField(field, untouched, state);
      return !has(row) && !(underMark.length > 0 && underMark.every(has)) && !(landedAs.length > 0 && landedAs.every(has));
    });
  };
  // A table put back here and not touched since gives way to the copy's, unless nobody else has touched that one: the
  // copy has it as it was last confirmed, or as one of these saves sent it. Nor where work of its person's would go too.
  for (const [pieceId, putBack] of putBacks) {
    const { untouched } = putBack;
    const id = renames.get(pieceId) ?? pieceId;
    const mine = now.get(id);
    const row = rows.get(id);
    if (untouched === null || mine === undefined || row === undefined || row.noteHeld === true || !sameObjectState(untouched, mine)) continue;
    const asLeftHere = [confirmed.get(id), ...(sentStates.get(id) ?? [])].some((state) => state !== undefined && sameSavedPiece(state, row));
    if ((asLeftHere && !putBackSince(row)) || losesWork(row, putBack)) continue;
    base = [...base.filter((piece) => piece.id !== id), { ...mine, putBackAs: confirmed.get(id)?.putBackAs }];
  }
  base = base.map((piece) => (putBackSince(piece) ? { ...piece, putBackAs: confirmed.get(piece.id)?.putBackAs } : piece));
  // A table this page took away, its removal waiting or in a save whose answer was lost, that the copy holds. Whoever
  // puts one back stores it under a new mark. So under the mark this page knew, or with none, nobody has: that save
  // never landed, however many came since, and the removal stands, to go again. Put back since, the table stands.
  // It stands too where the copy is two or more revisions on from every save that carried the removal and holds the
  // row otherwise than this page last confirmed it or sent it: somebody has changed it since, and a page of the
  // previous release, which writes every row without its mark, may have stored their put-back of it as it did so.
  const changedSince = (id: string, row: EditorObject): boolean => {
    const on = copyRevision;
    const carrying = saves.filter((save) => save.removed.has(id));
    if (on === undefined || carrying.length === 0 || carrying.some((save) => on < save.revision + 2) || row.noteHeld === true) return false;
    return ![confirmed.get(id), ...(sentStates.get(id) ?? [])].some((state) => state !== undefined && sameSavedPiece(state, row));
  };
  const comingBack = !merging ? [] : base.flatMap(({ id }) => {
    const row = now.has(id) ? undefined : rows.get(id);
    return row !== undefined && (putBackSince(row) || changedSince(id, row)) ? [row] : [];
  });
  const givenUp = new Set(comingBack.map((row) => row.id));
  if (givenUp.size > 0) base = [...base.filter((piece) => !givenUp.has(piece.id)), ...comingBack];
  const changed = renames.size > 0 || givenUp.size > 0 || base.length !== held.baseObjects.length
    || base.some((piece, index) => piece !== held.baseObjects[index]);
  return changed
    ? { renames, objects: [...objects, ...comingBack], base, changed, givenUp }
    : { renames, objects: held.objects, base: held.baseObjects, changed, givenUp };
}
