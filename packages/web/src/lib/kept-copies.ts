import type { EditorObject } from "../stores/editor-store.js";
import { changedBetween, sameObjectState } from "./layout-live/live-document.js";
import { plannerDraftBaseObjects, type AnonymousPlannerDraft } from "./anonymous-planner-draft.js";
import { sameSavedPiece } from "./saved-layout-content.js";

// ---------------------------------------------------------------------------
// Copies of one layout's unsaved work, kept on this device by pages that have
// gone (a second tab, a reload, a crash), brought back together. Each page
// keeps its work under a key of its own when the layout's key holds another
// page's (anonymous-planner-draft.ts), so a second tab never writes over the
// first. Opening the layout brings back every copy whose page has gone, the
// oldest first, each as an undo step of its own: only what that page changed,
// by the base it was edited from, goes over what is there by then, so the
// stage one tab moved and the chairs another added both stand. Where both
// changed one piece the later copy's stands, and Undo goes back to the other.
//
// A piece is one piece across copies when they sent it under the same
// identity, or it has the same local id: a page's own new pieces have ids no
// other page makes, except numbered ones (`local-<n>`), which two pages can
// both make; those are one piece only within the numbers of a copy both
// pages brought back. A piece sent under an identity the document already
// holds as a row is that row.
// ---------------------------------------------------------------------------

const LOCAL_ID = /^local-/u;
const NUMBERED_LOCAL_ID = /^local-(\d+)$/u;

function numberOf(id: string): number | null {
  const match = NUMBERED_LOCAL_ID.exec(id);
  return match?.[1] === undefined ? null : Number(match[1]);
}

/** Work kept by several pages, as one copy and as the copies it was made from. */
export interface KeptWork {
  /** Every copy as one: as if one page had read the base the first of them was edited from and made each change. */
  readonly draft: AnonymousPlannerDraft;
  /** The copies, oldest first, each piece under the id it goes by in `draft`. */
  readonly copies: readonly AnonymousPlannerDraft[];
}

/** Whether a numbered local id in two copies is one piece: both carry a copy that held it. */
function onePiece(id: string, earlier: AnonymousPlannerDraft | undefined, later: AnonymousPlannerDraft): boolean {
  const number = numberOf(id);
  if (number === null) return true;
  if (earlier === undefined) return false;
  const laterCarries = later.carries ?? [];
  return (earlier.carries ?? []).some((one) => one.through >= number
    && laterCarries.some((other) => other.page === one.page && other.at === one.at));
}

function renamed(copy: AnonymousPlannerDraft, renames: ReadonlyMap<string, string>): AnonymousPlannerDraft {
  const to = (id: string): string => renames.get(id) ?? id;
  return {
    ...copy,
    objects: copy.objects.map((object) => (renames.has(object.id) ? { ...object, id: to(object.id) } : object)),
    ...(copy.base === undefined ? {} : { base: { changed: copy.base.changed, addedIds: copy.base.addedIds.map(to) } }),
    ...(copy.identities === undefined
      ? {}
      : { identities: copy.identities.map(([localId, identity]): [string, string] => [to(localId), identity]) }),
  };
}

/** The copies, each new piece under one id however many copies hold it, and never one id for two pieces. */
function oneIdPerPiece(copies: readonly AnonymousPlannerDraft[]): AnonymousPlannerDraft[] {
  let highest = 0;
  for (const copy of copies) for (const object of copy.objects) highest = Math.max(highest, numberOf(object.id) ?? 0);
  const byIdentity = new Map<string, string>();
  const firstIn = new Map<string, number>();
  return copies.map((copy, index) => {
    const sentUnder = new Map(copy.identities ?? []);
    const renames = new Map<string, string>();
    const taken = new Set<string>();
    for (const object of copy.objects) {
      if (!LOCAL_ID.test(object.id)) {
        taken.add(object.id);
        continue;
      }
      const identity = sentUnder.get(object.id);
      const known = identity === undefined ? undefined : byIdentity.get(identity);
      let id = object.id;
      if (known !== undefined) {
        id = known;
      } else {
        const earlier = firstIn.get(object.id);
        if (earlier !== undefined && earlier !== index && !onePiece(object.id, copies[earlier], copy)) id = `local-${String(++highest)}`;
      }
      if (taken.has(id)) id = `local-${String(++highest)}`;
      taken.add(id);
      if (identity !== undefined && known === undefined) byIdentity.set(identity, id);
      if (!firstIn.has(id)) firstIn.set(id, index);
      if (id !== object.id) renames.set(object.id, id);
    }
    return renames.size === 0 ? copy : renamed(copy, renames);
  });
}

/** `doc` with what one copy changed, by its own base (`fallback` for a copy with none), and nothing else. */
function withCopy(doc: readonly EditorObject[], copy: AnonymousPlannerDraft, fallback: readonly EditorObject[]): readonly EditorObject[] {
  const base = plannerDraftBaseObjects(copy) ?? fallback;
  const changed = changedBetween(base, copy.objects);
  if (changed.size === 0) return doc;
  const inBase = new Set(base.map((object) => object.id));
  const sentUnder = new Map(copy.identities ?? []);
  const result = [...doc];
  const at = new Map(result.map((object, index) => [object.id, index]));
  for (const piece of copy.objects) {
    if (!changed.has(piece.id)) continue;
    // A new piece sent under an identity the document holds as a row is that row.
    const identity = inBase.has(piece.id) ? undefined : sentUnder.get(piece.id);
    const id = identity !== undefined && at.has(identity) ? identity : piece.id;
    const placed = id === piece.id ? piece : { ...piece, id };
    const index = at.get(id);
    if (index === undefined) {
      at.set(id, result.length);
      result.push(placed);
    } else {
      result[index] = placed;
    }
  }
  const still = new Set(copy.objects.map((object) => object.id));
  const gone = new Set(base.filter((object) => changed.has(object.id) && !still.has(object.id)).map((object) => object.id));
  return gone.size === 0 ? result : result.filter((object) => !gone.has(object.id));
}

/** The document after each copy in turn, from `start`: one entry per copy. */
export function keptCopiesApplied(
  start: readonly EditorObject[],
  copies: readonly AnonymousPlannerDraft[],
  fallback: readonly EditorObject[],
): (readonly EditorObject[])[] {
  const after: (readonly EditorObject[])[] = [];
  let doc = start;
  for (const copy of copies) {
    doc = withCopy(doc, copy, fallback);
    after.push(doc);
  }
  return after;
}

/**
 * What copies made on older versions than the server's changed that the server
 * has changed since: each such piece as the oldest of those copies had it
 * before changing it, and the oldest version any of them was made on. A piece
 * a copy changed that the server holds as that copy's base did is no overlap,
 * nor one the server already holds as the copy left it (the copy's own save,
 * stored with its answer lost, or the very change made by someone else), nor
 * a piece a copy placed, nor one the copy and the server both took away.
 * A copy from an older version without a base cannot be told apart: its own
 * version is the question's, with no piece named.
 */
function overlapWithServer(
  copies: readonly AnonymousPlannerDraft[],
  serverRevision: number,
  serverObjects: readonly EditorObject[],
): { readonly states: ReadonlyMap<string, EditorObject>; readonly from: number | null } {
  const server = new Map(serverObjects.map((object) => [object.id, object]));
  const states = new Map<string, { readonly state: EditorObject; readonly revision: number }>();
  let from: number | null = null;
  for (const copy of copies) {
    if (copy.baseRevision >= serverRevision) continue;
    const base = plannerDraftBaseObjects(copy);
    if (base === null) {
      from = Math.min(from ?? copy.baseRevision, copy.baseRevision);
      continue;
    }
    const changed = changedBetween(base, copy.objects);
    const kept = new Map(copy.objects.map((object) => [object.id, object]));
    for (const piece of base) {
      if (!changed.has(piece.id)) continue;
      const now = server.get(piece.id);
      const left = kept.get(piece.id);
      if (now === undefined ? left === undefined : sameObjectState(now, piece) || (left !== undefined && sameSavedPiece(left, now))) continue;
      const known = states.get(piece.id);
      if (known === undefined || copy.baseRevision < known.revision) states.set(piece.id, { state: piece, revision: copy.baseRevision });
      from = Math.min(from ?? copy.baseRevision, copy.baseRevision);
    }
  }
  return { states: new Map([...states].map(([id, { state }]) => [id, state])), from };
}

/**
 * Several copies of one layout's work as one, to be restored as one would be.
 * It is built on the newest version any of them was edited from, the last the
 * person saw of the layout, or on the server's own when that is newer still.
 * Built on an older one, what a save changed between the two (a table one tab
 * took away or moved, then saved) went back as it had been, untouched by every
 * copy, and stood beside what was done since: a table taken away and a new one
 * put on its spot both stood.
 *
 * Copies made on older versions than the server's overwrite nothing newer
 * unless they changed a piece the server has changed since (overlapWithServer).
 * With no such piece the whole is restored as the server's own version's work,
 * and nobody is asked. With one, the whole is the question, from the oldest
 * such version, and the base holds each such piece as that copy had it before
 * changing it, so the question names exactly what the server changed under the
 * work brought back. A copy edited from a version ahead of the server's makes
 * the whole the question, from that version. `serverObjects` stands in for the
 * base of a copy that has none.
 */
export function keptWorkTogether(
  drafts: readonly AnonymousPlannerDraft[],
  serverRevision: number,
  serverObjects: readonly EditorObject[],
): KeptWork | null {
  const copies = oneIdPerPiece([...drafts].sort((a, b) => a.updatedAtMs - b.updatedAtMs));
  const newest = Math.max(...copies.map((copy) => copy.baseRevision));
  const frame = copies.find((copy) => copy.baseRevision === newest);
  if (frame === undefined) return null;
  const ahead = frame.baseRevision > serverRevision;
  const start = frame.baseRevision >= serverRevision ? plannerDraftBaseObjects(frame) ?? serverObjects : serverObjects;
  const overlap = ahead ? { states: new Map<string, EditorObject>(), from: null } : overlapWithServer(copies, serverRevision, serverObjects);
  const baseRevision = ahead ? frame.baseRevision : overlap.from ?? serverRevision;
  const objects = keptCopiesApplied(start, copies, serverObjects).at(-1) ?? start;
  const startIds = new Set(start.map((object) => object.id));
  const base = [
    ...start.map((object) => overlap.states.get(object.id) ?? object),
    ...[...overlap.states.values()].filter((object) => !startIds.has(object.id)),
  ];
  const baseIds = new Set(base.map((object) => object.id));
  const differing = changedBetween(base, objects);
  const present = new Set(objects.map((object) => object.id));
  const identities = new Map<string, string>();
  for (const copy of copies) {
    for (const [localId, identity] of copy.identities ?? []) if (present.has(localId)) identities.set(localId, identity);
  }
  const notesIncluded = copies.every((copy) => copy.notesIncluded === true);
  const draft: AnonymousPlannerDraft = {
    version: frame.version,
    configId: frame.configId,
    spaceId: frame.spaceId,
    venueId: frame.venueId,
    baseRevision,
    updatedAtMs: Math.max(...copies.map((copy) => copy.updatedAtMs)),
    hasUnsavedLocalChanges: true,
    ownerUserId: frame.ownerUserId ?? null,
    base: {
      changed: base.filter((object) => differing.has(object.id)),
      addedIds: objects.filter((object) => !baseIds.has(object.id)).map((object) => object.id),
    },
    ...(notesIncluded ? { notesIncluded: true } : {}),
    objects: [...objects],
    ...(identities.size === 0 ? {} : { identities: [...identities] }),
  };
  return { draft, copies };
}
