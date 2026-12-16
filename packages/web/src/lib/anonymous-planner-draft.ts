import { z } from "zod";
import type { EditorObject } from "../stores/editor-store.js";
import { changedBetween, sameObjectState } from "./layout-live/live-document.js";
import { sameSavedPiece } from "./saved-layout-content.js";
import {
  MAX_PLANNER_DRAFT_AGE_MS,
  anonymousPlannerDraftKey,
  signedInPlannerDraftKey,
} from "./planner-draft-storage.js";

export { anonymousPlannerDraftKey, signedInPlannerDraftKey };

// ---------------------------------------------------------------------------
// Unsaved planner work kept on this device (localStorage), so it survives a
// closed tab, a reload or a dropped network until the server has it.
//
// Guests' drafts began here (hence the name); signed-in layouts use the same
// store under a key of their own, `venviewer:planner-draft:<userId>:<configId>`,
// so one person's unsaved work is never offered to another person on a shared
// machine. A draft records the server revision it was edited from and, as a
// delta, the server objects it changed, so a draft the server has since moved
// past can be restored as unsaved work that meets the conflict honestly
// rather than overwriting the newer copy or being thrown away.
//
// Each draft names the page that wrote it (planner-page-lock.ts). A page never
// writes over another page's work: it keeps its copy under the layout's key
// when that key is free, its own already, or holds a copy this page brought
// back and carries; otherwise under a key of its own, the layout's key and its
// page id (`<key>:<page>`). Pages from before this kept everything under the
// layout's key alone, and still read it, so the first page with unsaved work
// keeps its copy where they look. A page with nothing unsaved removes only its
// own copy and those it carries, and a second tab can tell another open tab's
// in-progress work from work a closed tab left behind. Bringing several copies
// back together is kept-copies.ts; expiry and sign-out housekeeping live in
// planner-draft-storage.ts.
// ---------------------------------------------------------------------------

const DRAFT_VERSION = 1;
const MAX_DRAFT_OBJECTS = 1_000;
/** More copies than one person could have left of one layout. */
const MAX_CARRIED_COPIES = 100;

const EditorObjectDraftSchema = z.object({
  id: z.string().min(1),
  assetDefinitionId: z.string().min(1),
  positionX: z.number(),
  positionY: z.number(),
  positionZ: z.number(),
  rotationX: z.number(),
  rotationY: z.number(),
  rotationZ: z.number(),
  // Matches the API's positive uniform-scale contract. Corrupt/legacy drafts
  // are discarded rather than restoring a scene the renderer must reinterpret.
  scale: z.number().positive(),
  sortOrder: z.number().int(),
  clothed: z.boolean(),
  clothStyle: z.enum(["black", "white"]).nullable().default(null),
  tableSetting: z.enum(["dinner"]).nullable().default(null),
  // DRESSING (C2) fields default so pre-C2 drafts still restore.
  chairStyle: z.string().max(40).nullable().default(null),
  centerpiece: z.string().max(80).nullable().default(null),
  groupId: z.string().nullable(),
  label: z.string().max(80).optional(),
  notes: z.string(),
  // The server's mark that the piece holds a note this browser is not shown.
  noteHeld: z.boolean().optional(),
});

/** A copy another copy holds the work of: the page that wrote it, when, and the highest numbered local id in it. */
const CarriedCopySchema = z.object({
  page: z.string().min(1).max(100).nullable(),
  at: z.number().int().nonnegative(),
  through: z.number().int().nonnegative(),
});

/** The server document a draft was edited from, as what the draft changed. */
const DraftBaseSchema = z.object({
  /** The server's copy of every object the draft changed or removed. */
  changed: z.array(EditorObjectDraftSchema).max(MAX_DRAFT_OBJECTS),
  /** Objects the draft placed that the server did not have. */
  addedIds: z.array(z.string().min(1)).max(MAX_DRAFT_OBJECTS),
});

const AnonymousPlannerDraftSchema = z.object({
  version: z.literal(DRAFT_VERSION),
  configId: z.string().min(1),
  spaceId: z.string().min(1),
  venueId: z.string().min(1),
  baseRevision: z.number().int().min(1),
  updatedAtMs: z.number().int().nonnegative(),
  hasUnsavedLocalChanges: z.boolean(),
  /** The signed-in person whose work this is; null or absent for a guest. */
  ownerUserId: z.string().min(1).nullable().optional(),
  /** The page that wrote it (planner-page-lock.ts); absent on older drafts. */
  writerPageId: z.string().min(1).max(100).optional(),
  /** Absent on drafts written before drafts carried their base. */
  base: DraftBaseSchema.optional(),
  /** True when the page that kept this had read the plan with its notes (a
   *  guest plan's notes go only to the browser that made it). Absent on a
   *  draft from before drafts said so, which counts as "had not". */
  notesIncluded: z.boolean().optional(),
  objects: z.array(EditorObjectDraftSchema).max(MAX_DRAFT_OBJECTS),
  /** Each piece not yet answered and the identity it was sent under (lib/unheard-save), so
   *  that after a reload it goes again under the same one. Absent on older drafts. */
  identities: z.array(z.tuple([z.string().min(1), z.uuid()])).max(MAX_DRAFT_OBJECTS).optional(),
  /** The copies of other pages whose work this one holds: they were brought back into its page. Pages from before
   *  this neither write nor read it. Absent for none. */
  carries: z.array(CarriedCopySchema).max(MAX_CARRIED_COPIES).optional(),
  /** The identity each piece this page had sent, not yet answered, then took away, went under: a save of it may have
   *  been stored with its answer lost, and a row under it is that piece (plannerDraftWithRowsSentAway). Pages from
   *  before this neither write nor read it. Absent for none. */
  sentAway: z.array(z.uuid()).max(MAX_DRAFT_OBJECTS).optional(),
  /** Pieces as a save of this page's, not yet answered, sent them, where the person has changed them since or taken
   *  them away: that save may have been stored with its answer lost, and a row held exactly so is that save's
   *  (plannerDraftWithRowsSentAs, plannerDraftWithRowsSentAway). Pages from before this neither write nor read it.
   *  Absent for none. */
  sentAs: z.array(EditorObjectDraftSchema).max(MAX_DRAFT_OBJECTS).optional(),
});

export type AnonymousPlannerDraft = z.infer<typeof AnonymousPlannerDraftSchema>;
type DraftObject = AnonymousPlannerDraft["objects"][number];

/** A copy of a layout's unsaved work on this device, and the key it is under. */
export interface KeptCopy {
  readonly key: string;
  readonly draft: AnonymousPlannerDraft;
}

/** A copy this page brought back and holds the work of: where it is, and its mark (who wrote it, when). */
export interface CarriedCopy {
  readonly key: string;
  readonly page: string | null;
  readonly at: number;
  /** Its highest numbered local id: a piece numbered up to it, in two copies that both carry this one, is one piece. */
  readonly through: number;
}

const NUMBERED_LOCAL_ID = /^local-(\d+)$/u;

/** The highest `local-<n>` among these pieces; 0 for none. */
export function highestNumberedLocalId(objects: readonly { readonly id: string }[]): number {
  let highest = 0;
  for (const object of objects) {
    const match = NUMBERED_LOCAL_ID.exec(object.id);
    if (match?.[1] !== undefined) highest = Math.max(highest, Number(match[1]));
  }
  return highest;
}

/** This copy, as a page that brought it back carries it. */
export function carriedCopyOf(copy: KeptCopy): CarriedCopy {
  return { key: copy.key, page: copy.draft.writerPageId ?? null, at: copy.draft.updatedAtMs, through: highestNumberedLocalId(copy.draft.objects) };
}

export interface PersistAnonymousPlannerDraftInput {
  readonly configId: string | null;
  readonly spaceId: string | null;
  readonly venueId: string | null;
  readonly configRevision: number | null;
  readonly isPublicPreview: boolean;
  readonly objects: readonly EditorObject[];
  readonly isDirty: boolean;
  /** The last document the server confirmed (the editor's baseObjects). */
  readonly baseObjects?: readonly EditorObject[];
  /** The signed-in person editing; null or absent for a guest. */
  readonly ownerUserId?: string | null;
  /** The page keeping it. With it, a page with nothing to keep never removes
   *  a draft another page wrote; without it, any draft under the key goes. */
  readonly writerPageId?: string;
  /** The open plan was read with its notes (the editor's notesIncluded). */
  readonly notesIncluded?: boolean;
  /** The identity each piece not yet answered was sent under, by its local id. */
  readonly identities?: ReadonlyMap<string, string>;
  /** Copies of other pages this page brought back and holds the work of (kept-copies.ts). The copy written says so,
   *  and they go once it is written, or once the work is saved; never while this page's own work is not kept. */
  readonly carries?: readonly CarriedCopy[];
  /** Pieces as an unanswered save of this page's sent them, where the person has changed them since or taken them away. */
  readonly sentAs?: readonly EditorObject[];
}

export interface ReadPlannerDraftExpectation {
  readonly spaceId: string;
  readonly venueId: string;
  /** The server's current revision. */
  readonly baseRevision: number;
  /** Whose draft to read; null or absent reads the guest draft. */
  readonly ownerUserId?: string | null;
}

function draftKey(configId: string, ownerUserId: string | null): string {
  return ownerUserId === null ? anonymousPlannerDraftKey(configId) : signedInPlannerDraftKey(ownerUserId, configId);
}

/** The key this layout's unsaved work is kept under, for this person or a guest. */
export function plannerDraftKeyFor(configId: string, ownerUserId: string | null): string {
  return draftKey(configId, ownerUserId);
}

function storageAvailable(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    // Some browsers throw on access when site data is blocked.
    return null;
  }
}

function removeKey(key: string): void {
  const storage = storageAvailable();
  if (storage === null) return;
  try {
    storage.removeItem(key);
  } catch {
    // Best effort only. Draft persistence must never block planning.
  }
}

/** Who wrote the copy under a key, and when; null when nothing is there. A value that cannot be read says neither. */
interface CopyMark {
  readonly page: string | undefined;
  readonly at: number | undefined;
}

/** The mark of a stored value. */
function markIn(raw: string): CopyMark {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return { page: undefined, at: undefined };
    const page: unknown = Reflect.get(parsed, "writerPageId");
    const at: unknown = Reflect.get(parsed, "updatedAtMs");
    return { page: typeof page === "string" ? page : undefined, at: typeof at === "number" ? at : undefined };
  } catch {
    return { page: undefined, at: undefined };
  }
}

function storedMark(storage: Storage, key: string): CopyMark | null {
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return { page: undefined, at: undefined };
  }
  return raw === null ? null : markIn(raw);
}

/** The page a stored value names as its writer (a storage event's new value); undefined when it names none. */
export function plannerDraftWriterIn(raw: string): string | undefined {
  return markIn(raw).page;
}

function hasKey(storage: Storage, key: string): boolean {
  try {
    return storage.getItem(key) !== null;
  } catch {
    return false;
  }
}

/** The key a page keeps its own copy under when the layout's key holds another page's work. */
function pageKey(layoutKey: string, pageId: string): string {
  return `${layoutKey}:${pageId}`;
}

/** Every key under this prefix, read before any is removed. */
function keysUnder(storage: Storage, prefix: string): string[] {
  const keys: string[] = [];
  try {
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key !== null && key.startsWith(prefix)) keys.push(key);
    }
  } catch {
    return [];
  }
  return keys;
}

/** Remove the copy under the layout's key if it is this page's; another page's in-progress work is left alone. */
function removeUnlessAnotherPages(key: string, writerPageId: string | undefined): void {
  if (writerPageId !== undefined) {
    const storage = storageAvailable();
    if (storage === null) return;
    const writer = storedMark(storage, key)?.page;
    if (writer !== undefined && writer !== writerPageId) return;
  }
  removeKey(key);
}

/** Remove this page's own copies of a layout: under the layout's key if it is this page's, and under its own key. */
function removeOwnCopies(layoutKey: string, writerPageId: string | undefined): void {
  removeUnlessAnotherPages(layoutKey, writerPageId);
  if (writerPageId !== undefined) removeKey(pageKey(layoutKey, writerPageId));
}

/** Remove each carried copy still as it was carried (a key since written again holds other work); never `written`. */
function removeCarried(carried: readonly CarriedCopy[], written: string | null): void {
  const storage = storageAvailable();
  if (storage === null) return;
  for (const copy of carried) {
    if (copy.key === written) continue;
    const mark = storedMark(storage, copy.key);
    if (mark === null || (mark.page ?? null) !== copy.page || mark.at !== copy.at) continue;
    removeKey(copy.key);
  }
}

/** Forget every copy of this layout's unsaved work on this device: the
 *  person's own and any guest copy (they chose the server's version). */
export function discardPlannerDraft(configId: string, ownerUserId: string | null): void {
  if (ownerUserId !== null) removeKey(signedInPlannerDraftKey(ownerUserId, configId));
  removeKey(anonymousPlannerDraftKey(configId));
}

/**
 * Forget the work one page gave up (the person chose the server's version):
 * its own copies, the person's and a guest's, and the copies it carried, whose
 * work was on its screen. Other pages' copies stay.
 */
export function discardPageCopies(configId: string, ownerUserId: string | null, writerPageId: string, carried: readonly CarriedCopy[]): void {
  if (ownerUserId !== null) removeOwnCopies(signedInPlannerDraftKey(ownerUserId, configId), writerPageId);
  removeOwnCopies(anonymousPlannerDraftKey(configId), writerPageId);
  removeCarried(carried, null);
}

/** Forget the one copy this draft was read from (the server already holds it). */
export function forgetPlannerDraft(draft: AnonymousPlannerDraft): void {
  removeKey(draftKey(draft.configId, draft.ownerUserId ?? null));
}

/** Forget these copies (the server already holds their work, or they change nothing), each only if still as read. */
export function forgetKeptCopies(copies: readonly KeptCopy[]): void {
  removeCarried(copies.map(carriedCopyOf), null);
}

/** Where this page's copy of a layout is: the layout's key, its own key, or nowhere (null). */
export function plannerDraftCopyKey(configId: string, ownerUserId: string | null, writerPageId: string): string | null {
  const storage = storageAvailable();
  if (storage === null) return null;
  const layoutKey = draftKey(configId, ownerUserId);
  if (storedMark(storage, layoutKey)?.page === writerPageId) return layoutKey;
  const own = pageKey(layoutKey, writerPageId);
  return hasKey(storage, own) ? own : null;
}

/**
 * The key this page keeps its copy under (see the header): the layout's key
 * when it is this page's already; its own key once it has one; the layout's
 * key when nothing is there, or a copy this page carries; else its own. No
 * other page's work is ever written over.
 */
function keyToKeep(storage: Storage, layoutKey: string, writerPageId: string, carried: readonly CarriedCopy[]): string {
  const own = pageKey(layoutKey, writerPageId);
  const holder = storedMark(storage, layoutKey);
  if (holder?.page === writerPageId) return layoutKey;
  if (hasKey(storage, own)) return own;
  if (holder === null) return layoutKey;
  const heldHere = carried.some((copy) => copy.key === layoutKey && copy.page === (holder.page ?? null) && copy.at === holder.at);
  return heldHere ? layoutKey : own;
}

function baseDelta(
  base: readonly EditorObject[],
  objects: readonly EditorObject[],
): AnonymousPlannerDraft["base"] {
  const differing = changedBetween(base, objects);
  const baseIds = new Set(base.map((object) => object.id));
  // A note carried onto a newer version with its mark (lib/guest-plan-notes
  // keepingConfirmedNotes) is kept as it stands: the mark says no save has
  // confirmed the note, and a copy rebuilt from the working piece would lose it.
  const changed = base.filter((object) => differing.has(object.id) || (object.noteHeld === true && object.notes !== ""));
  const addedIds = objects.filter((object) => !baseIds.has(object.id)).map((object) => object.id);
  if (changed.length > MAX_DRAFT_OBJECTS || addedIds.length > MAX_DRAFT_OBJECTS) return undefined;
  return { changed, addedIds };
}

/**
 * Keep (or forget) this layout's unsaved work on this device. Returns true
 * only when the current work is now stored here; false when there is nothing
 * unsaved, nobody it could belong to, or the browser refused the write.
 */
export function persistAnonymousPlannerDraft(
  input: PersistAnonymousPlannerDraftInput,
): boolean {
  if (input.configId === null) return false;
  const owner = input.ownerUserId ?? null;
  const writer = input.writerPageId;
  const carried = input.carries ?? [];
  // A guest copy is obsolete once the layout is claimed, or once a signed-in
  // person's own copy (which restored it) carries the work: left behind, it
  // would come back later as an old draft meeting a conflict of its own.
  if (!input.isPublicPreview || owner !== null) removeOwnCopies(anonymousPlannerDraftKey(input.configId), writer);
  // Private work with no signed-in owner has no key it could safely live under.
  if (owner === null && !input.isPublicPreview) return false;
  const key = draftKey(input.configId, owner);

  if (!input.isDirty || input.objects.length > MAX_DRAFT_OBJECTS) {
    // Over the cap an older copy would restore less than the person has:
    // drop it rather than offer it later as their work.
    removeOwnCopies(key, writer);
    // Saved, the work of the copies brought back is on the server. Over the
    // cap it is in this page alone: those copies stay.
    if (!input.isDirty) removeCarried(carried, null);
    return false;
  }

  if (input.spaceId === null || input.venueId === null || input.configRevision === null) return false;

  const storage = storageAvailable();
  if (storage === null) return false;
  const target = writer === undefined ? key : keyToKeep(storage, key, writer, carried);
  const carries = carried.filter((copy) => copy.page !== writer).map(({ page, at, through }) => ({ page, at, through }));

  const base = input.baseObjects === undefined ? undefined : baseDelta(input.baseObjects, input.objects);
  const sentUnder = input.identities ?? new Map<string, string>();
  const identities = input.objects.flatMap((object): [string, string][] => {
    const identity = sentUnder.get(object.id);
    return identity === undefined ? [] : [[object.id, identity]];
  });
  // A piece sent and taken away since: its identity is kept, so a row a lost answer hid can be taken away too.
  const present = new Set(input.objects.map((object) => object.id));
  const sentAway = [...sentUnder].flatMap(([localId, identity]) => (present.has(localId) ? [] : [identity])).slice(-MAX_DRAFT_OBJECTS);
  // A piece sent as it no longer is: a row held as it was sent can be changed back too.
  const sentAs = (input.sentAs ?? []).slice(-MAX_DRAFT_OBJECTS);
  const draft: AnonymousPlannerDraft = {
    version: DRAFT_VERSION,
    configId: input.configId,
    spaceId: input.spaceId,
    venueId: input.venueId,
    baseRevision: input.configRevision,
    updatedAtMs: Date.now(),
    hasUnsavedLocalChanges: true,
    ownerUserId: owner,
    ...(writer === undefined ? {} : { writerPageId: writer }),
    ...(base === undefined ? {} : { base }),
    ...(input.notesIncluded === true ? { notesIncluded: true } : {}),
    objects: [...input.objects],
    ...(identities.length === 0 ? {} : { identities }),
    ...(carries.length === 0 ? {} : { carries: carries.slice(-MAX_CARRIED_COPIES) }),
    ...(sentAway.length === 0 ? {} : { sentAway }),
    ...(sentAs.length === 0 ? {} : { sentAs: [...sentAs] }),
  };

  try {
    storage.setItem(target, JSON.stringify(draft));
  } catch {
    // Quota/private-mode failures leave the live editor untouched, and the
    // work is honestly not kept on this device. Nothing else was written or
    // removed: every other copy, a carried one included, is as it was.
    return false;
  }
  // Kept under the layout's key, an older copy under this page's own key goes.
  if (writer !== undefined && target === key) removeKey(pageKey(key, writer));
  // The copies brought back are held in this one now.
  removeCarried(carried, target);
  return true;
}

/**
 * Every copy of this layout's unsaved work on this device for this person (or
 * for a guest): under the layout's key and under each page's own key. One that
 * cannot be read, names another layout or person, has expired, or is from
 * another revision without its base goes, as readAnonymousPlannerDraft's.
 */
export function readPlannerDraftCopies(configId: string, expected: ReadPlannerDraftExpectation): KeptCopy[] {
  const storage = storageAvailable();
  if (storage === null) return [];
  const layoutKey = draftKey(configId, expected.ownerUserId ?? null);
  const copies: KeptCopy[] = [];
  for (const key of [layoutKey, ...keysUnder(storage, `${layoutKey}:`)]) {
    const draft = readDraftAt(storage, key, configId, expected);
    if (draft !== null) copies.push({ key, draft });
  }
  return copies;
}

/**
 * The unsaved work kept on this device for a layout, or null. A draft at the
 * server's revision restores as it is. A draft from another revision is
 * returned only when it carries its base (plannerDraftBaseObjects), so its
 * save can meet the newer copy as a conflict; one without is discarded.
 */
export function readAnonymousPlannerDraft(
  configId: string,
  expected: ReadPlannerDraftExpectation,
): AnonymousPlannerDraft | null {
  const storage = storageAvailable();
  if (storage === null) return null;
  return readDraftAt(storage, draftKey(configId, expected.ownerUserId ?? null), configId, expected);
}

/** The draft under one key, as readAnonymousPlannerDraft reads it; one that cannot be offered goes. */
function readDraftAt(
  storage: Storage,
  key: string,
  configId: string,
  expected: ReadPlannerDraftExpectation,
): AnonymousPlannerDraft | null {
  const owner = expected.ownerUserId ?? null;
  let raw: string | null;
  try {
    raw = storage.getItem(key);
  } catch {
    return null;
  }
  if (raw === null) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    removeKey(key);
    return null;
  }

  const result = AnonymousPlannerDraftSchema.safeParse(parsed);
  if (!result.success) {
    removeKey(key);
    return null;
  }

  const draft = result.data;
  const expired = Date.now() - draft.updatedAtMs > MAX_PLANNER_DRAFT_AGE_MS;
  const mismatched =
    draft.configId !== configId
    || draft.spaceId !== expected.spaceId
    || draft.venueId !== expected.venueId
    || (draft.ownerUserId ?? null) !== owner;
  const unrestorable = draft.baseRevision !== expected.baseRevision && draft.base === undefined;

  if (expired || mismatched || unrestorable) {
    removeKey(key);
    return null;
  }

  return draft.hasUnsavedLocalChanges ? draft : null;
}

/** The server document a draft was edited from, rebuilt from its delta;
 *  null for a draft written before drafts carried their base. */
export function plannerDraftBaseObjects(draft: AnonymousPlannerDraft): readonly EditorObject[] | null {
  const base = draft.base;
  if (base === undefined) return null;
  const changedById = new Map(base.changed.map((object) => [object.id, object]));
  const added = new Set(base.addedIds);
  const rebuilt: EditorObject[] = [];
  const kept = new Set<string>();
  for (const object of draft.objects) {
    if (added.has(object.id)) continue;
    rebuilt.push(changedById.get(object.id) ?? object);
    kept.add(object.id);
  }
  // What the draft removed comes back from the stored server copies.
  for (const object of base.changed) {
    if (!kept.has(object.id)) rebuilt.push(object);
  }
  return rebuilt;
}

/**
 * A draft kept by a page that had not read the plan's notes, for a plan now
 * read with them. A guest plan's notes go only to the browser that made it,
 * so such a page was shown every piece without its note and kept them that
 * way. Restored as it is, the draft would say the person cleared each note.
 *
 * So wherever the draft's own base held no note for a piece and the server's
 * copy holds one, the draft never read that note: its base takes it, and so
 * does the piece. Where the draft wrote a note of its own on such a piece,
 * the piece keeps both, the stored one first, as Replace does when it carries
 * a note to a table that has one: neither is put in place of words nobody on
 * that page was shown. A note the draft's base did hold was read, and what
 * the draft did with it (kept, changed or cleared) stands. A draft with no
 * base says nothing of what it read, so every piece of it is treated as
 * unread.
 *
 * For a draft that does not say it was read with the notes
 * (`notesIncluded`), against a read that included them.
 */
export function plannerDraftWithUnreadNotes(
  draft: AnonymousPlannerDraft,
  serverObjects: readonly EditorObject[],
): AnonymousPlannerDraft {
  const serverNotes = new Map<string, string>();
  for (const object of serverObjects) {
    if (object.notes.length > 0) serverNotes.set(object.id, object.notes);
  }
  if (serverNotes.size === 0) return draft;
  const readAs = new Map((draft.base?.changed ?? []).map((object) => [object.id, object.notes]));
  /** The note this piece never read, when its base held none. */
  const unread = (id: string, baseNote: string): string | undefined => baseNote.length === 0 ? serverNotes.get(id) : undefined;
  /** The piece with the note it never read: shown it now, it is no longer marked as holding one unseen. */
  const withNote = (object: DraftObject, note: string): DraftObject => {
    const { noteHeld, ...shown } = object;
    return noteHeld === undefined ? { ...object, notes: note } : { ...shown, notes: note };
  };
  const baseSays = draft.base !== undefined;
  const objects = draft.objects.map((object) => {
    // The base's note for a piece the draft changed is its stored copy's; for
    // one it left alone, the piece's own.
    const note = unread(object.id, baseSays ? readAs.get(object.id) ?? object.notes : "");
    if (note === undefined || object.notes === note) return object;
    return withNote(object, object.notes.length === 0 ? note : `${note}\n${object.notes}`);
  });
  if (draft.base === undefined) return { ...draft, objects };
  const changed = draft.base.changed.map((object) => {
    const note = unread(object.id, object.notes);
    return note === undefined ? object : withNote(object, note);
  });
  return { ...draft, objects, base: { ...draft.base, changed } };
}

/**
 * A draft with the rows the server holds under identities its page had sent
 * and then took away (`sentAway`), put into its base as rows the draft took
 * away. A save of such a piece may have been stored with its answer lost, and
 * the person took the piece away since; the page went before that could reach
 * the server. Read without them, the draft changed nothing it knew of and was
 * forgotten, and the piece stood again. A row held exactly as such a save sent
 * it (`sentAs`) goes into the base as it is. One someone has changed since goes
 * in as the page last sent it (sentBase): the draft still takes the piece away,
 * and the question its version is behind on names the other person's change,
 * never settling it unsaid either way. A row the draft still holds, or its base
 * already names, is left as it is. For a draft with a base only.
 */
export function plannerDraftWithRowsSentAway(
  draft: AnonymousPlannerDraft,
  serverObjects: readonly EditorObject[],
): AnonymousPlannerDraft {
  const away = new Set(draft.sentAway ?? []);
  if (away.size === 0 || draft.base === undefined) return draft;
  const known = new Set([...draft.objects, ...draft.base.changed].map((object) => object.id));
  const rows = serverObjects.flatMap((row) => (away.has(row.id) && !known.has(row.id) ? [sentBase(draft.sentAs ?? [], row)] : []));
  if (rows.length === 0) return draft;
  return { ...draft, base: { ...draft.base, changed: [...draft.base.changed, ...rows] } };
}

/**
 * What a row goes into a draft's base as, for a piece a save of the draft's
 * page sent (`sent`, oldest first) and the person has changed or taken away
 * since: the row itself where the server holds it exactly as one of them sent
 * it (or none was kept, from a page before sent states were), else the state
 * the page last sent, so the draft keeps the person's change and the question
 * names what someone else did to the piece since. A row holding a note this
 * browser is not shown goes in as it is, its mark with it, so nothing takes
 * the piece away over that note.
 */
function sentBase(sent: readonly EditorObject[], row: EditorObject): EditorObject {
  const states = sent.filter((piece) => piece.id === row.id);
  if (row.noteHeld === true || states.length === 0 || states.some((piece) => sameSavedPiece(piece, row))) return row;
  return states.at(-1) ?? row;
}

/**
 * A draft with the rows the server holds exactly as a save of its page's sent
 * them (`sentAs`), where the draft has those pieces otherwise now, put into its
 * base. Such a save may have been stored with its answer lost, and the person
 * changed the piece since: a dressing taken off again, a move put back where
 * the server had confirmed it. The page went before that could reach the
 * server. Read without them, such a draft changed nothing it knew of and was
 * forgotten, and the save's state stood. A row someone has changed since goes
 * in as the page last sent it (sentBase), so the question names their change
 * and the draft keeps the person's. A row still as the draft's own base holds
 * it (no save of it landed, and nobody touched it) is no change of anyone's,
 * and is left as it is, as is a row whose note is kept from this browser, or
 * one already as the draft has it. For a draft with a base only.
 */
export function plannerDraftWithRowsSentAs(
  draft: AnonymousPlannerDraft,
  serverObjects: readonly EditorObject[],
): AnonymousPlannerDraft {
  const sent = draft.sentAs ?? [];
  if (sent.length === 0 || draft.base === undefined) return draft;
  const rows = new Map(serverObjects.map((row) => [row.id, row]));
  const present = new Map(draft.objects.map((object) => [object.id, object]));
  const confirmed = new Map(draft.base.changed.map((object) => [object.id, object]));
  const changed = new Map(confirmed);
  let taken = false;
  for (const piece of sent) {
    const row = rows.get(piece.id);
    const mine = present.get(piece.id);
    if (row === undefined || mine === undefined || row.noteHeld === true || sameSavedPiece(mine, row)) continue;
    const own = confirmed.get(piece.id);
    if (own !== undefined && sameObjectState(own, row)) continue;
    changed.set(piece.id, sentBase(sent, row));
    taken = true;
  }
  if (!taken) return draft;
  return { ...draft, base: { ...draft.base, changed: [...changed.values()] } };
}

/**
 * The notes a draft kept without the plan's notes has read, once it is
 * restored where the plan is read with them (`restored`, from
 * plannerDraftWithUnreadNotes over `serverObjects`): the notes its own base
 * holds, and each note it had never read that the restore now shows on a
 * piece it has. Not one on a piece the draft took away: that piece is not on
 * screen, so its note was shown to nobody, and it stays unread (review of #388
 * at d917b3d0, XA1). A draft with no base shows the server's note on every
 * piece it has, so it has read those.
 */
export function plannerDraftNotesRead(
  kept: AnonymousPlannerDraft,
  restored: AnonymousPlannerDraft,
  serverObjects: readonly EditorObject[],
): readonly EditorObject[] {
  const onScreen = new Set(restored.objects.map((object) => object.id));
  const shown = plannerDraftBaseObjects(restored);
  if (shown === null) return serverObjects.filter((object) => onScreen.has(object.id));
  const readBefore = new Map((plannerDraftBaseObjects(kept) ?? []).map((object) => [object.id, object]));
  return shown.map((object) => (onScreen.has(object.id) ? object : readBefore.get(object.id) ?? object));
}
