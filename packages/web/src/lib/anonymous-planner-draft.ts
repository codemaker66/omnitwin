import { z } from "zod";
import type { EditorObject } from "../stores/editor-store.js";
import { changedBetween, sameObjectState } from "./layout-live/live-document.js";
import {
  MAX_PLANNER_DRAFT_AGE_MS,
  anonymousPlannerDraftKey,
  signedInPlannerDraftKey,
} from "./planner-draft-storage.js";
import type { PutBack } from "./unheard-save.js";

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
// Tabs share the key. Each draft names the page that wrote it
// (planner-page-lock.ts), so a page with nothing unsaved never removes another
// page's work, and a second tab can tell another open tab's in-progress work
// from work a closed tab left behind. Expiry and sign-out housekeeping live in
// planner-draft-storage.ts.
// ---------------------------------------------------------------------------

const DRAFT_VERSION = 1;
const MAX_DRAFT_OBJECTS = 1_000;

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
  // The server's mark of the put-back the piece stands by.
  putBackAs: z.string().optional(),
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
  /** When the person last changed this work. */
  updatedAtMs: z.number().int().nonnegative(),
  /** When it was last written here, which its age is counted from. Absent on older drafts. */
  keptAtMs: z.number().int().nonnegative().optional(),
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
  /** Each piece put back whose mark is still to be stored (lib/unheard-save PutBack): the piece, the mark, and
   *  whether it stands just as it was put back, with no unsaved work of its person's on it. Absent when there is none. */
  putBacks: z.array(z.tuple([z.string().min(1), z.string().min(1), z.boolean()])).max(MAX_DRAFT_OBJECTS).optional(),
});

export type AnonymousPlannerDraft = z.infer<typeof AnonymousPlannerDraftSchema>;
type DraftObject = AnonymousPlannerDraft["objects"][number];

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
  /** The pieces put back whose marks are still to be stored, by id. */
  readonly putBacks?: ReadonlyMap<string, PutBack>;
  /** When the person last changed this work, where that is not now: work kept again as it was says its own time. */
  readonly editedAtMs?: number;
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

/** One field of the draft under this key, as it is written there; undefined when there is none to read. */
function storedField(storage: Storage, key: string, field: "writerPageId" | "baseRevision"): unknown {
  try {
    const raw = storage.getItem(key);
    if (raw === null) return undefined;
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? Reflect.get(parsed, field) : undefined;
  } catch {
    return undefined;
  }
}

/** The page that wrote the draft under this key; undefined when none says. */
function storedWriter(storage: Storage, key: string): string | undefined {
  const writer = storedField(storage, key, "writerPageId");
  return typeof writer === "string" ? writer : undefined;
}

/** The revision this layout's copy on this device goes on from; null when there is no copy. */
export function plannerDraftKeptFrom(configId: string | null, ownerUserId: string | null): number | null {
  const storage = storageAvailable();
  if (storage === null || configId === null) return null;
  const revision = storedField(storage, draftKey(configId, ownerUserId), "baseRevision");
  return typeof revision === "number" ? revision : null;
}

/**
 * Whether this device has kept work for the layout that this planner would
 * open for the person: under their own account, or, while the layout is a
 * visitor's, under nobody's. A layout that is somebody's is never opened with
 * nobody's work, so a copy left from before it was claimed does not count.
 * While a page does not know yet who is there, anyone's counts. Only whether
 * it is there is asked, never what it says: Trades Hall Studio asks the same
 * before it offers the way back to that work, and the two answers have to agree.
 */
export function plannerDraftIsHere(
  { id: configId, isPublicPreview }: { readonly id: string; readonly isPublicPreview: boolean },
  ownerUserId: string | null,
  whoIsKnown: boolean,
): boolean {
  const storage = storageAvailable();
  if (storage === null) return false;
  try {
    if (isPublicPreview && storage.getItem(anonymousPlannerDraftKey(configId)) !== null) return true;
    if (whoIsKnown) return ownerUserId !== null && storage.getItem(signedInPlannerDraftKey(ownerUserId, configId)) !== null;
    const [start = "", end = ""] = signedInPlannerDraftKey("*", configId).split("*");
    return Array.from({ length: storage.length }, (_, index) => storage.key(index) ?? "").some((key) => key.startsWith(start) && key.endsWith(end));
  } catch {
    return false;
  }
}

/** Remove this page's own copy; another page's in-progress work is left alone. */
function removeUnlessAnotherPages(key: string, writerPageId: string | undefined): void {
  if (writerPageId !== undefined) {
    const storage = storageAvailable();
    if (storage === null) return;
    const writer = storedWriter(storage, key);
    if (writer !== undefined && writer !== writerPageId) return;
  }
  removeKey(key);
}

/** Forget every copy of this layout's unsaved work on this device: the
 *  person's own and any guest copy (they chose the server's version). */
export function discardPlannerDraft(configId: string, ownerUserId: string | null): void {
  if (ownerUserId !== null) removeKey(signedInPlannerDraftKey(ownerUserId, configId));
  removeKey(anonymousPlannerDraftKey(configId));
}

/** Forget the one copy this draft was read from (the server already holds it). */
export function forgetPlannerDraft(draft: AnonymousPlannerDraft): void {
  removeKey(draftKey(draft.configId, draft.ownerUserId ?? null));
}

function baseDelta(
  base: readonly EditorObject[],
  objects: readonly EditorObject[],
): AnonymousPlannerDraft["base"] {
  const differing = changedBetween(base, objects);
  const marks = new Map(objects.map((object) => [object.id, object.putBackAs]));
  const baseIds = new Set(base.map((object) => object.id));
  // A note carried onto a newer version with its mark (lib/guest-plan-notes
  // keepingConfirmedNotes) is kept as it stands: the mark says no save has
  // confirmed the note, and a copy rebuilt from the working piece would lose it.
  // So is one under another put-back's mark than the working piece carries.
  const changed = base.filter((object) => differing.has(object.id) || (object.noteHeld === true && object.notes !== "")
    || object.putBackAs !== marks.get(object.id));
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
  // A guest copy is obsolete once the layout is claimed, or once a signed-in
  // person's own copy (which restored it) carries the work: left behind, it
  // would come back later as an old draft meeting a conflict of its own.
  if (!input.isPublicPreview || owner !== null) removeUnlessAnotherPages(anonymousPlannerDraftKey(input.configId), writer);
  // Private work with no signed-in owner has no key it could safely live under.
  if (owner === null && !input.isPublicPreview) return false;
  const key = draftKey(input.configId, owner);

  if (!input.isDirty || input.objects.length > MAX_DRAFT_OBJECTS) {
    // Over the cap an older copy would restore less than the person has:
    // drop it rather than offer it later as their work.
    removeUnlessAnotherPages(key, writer);
    return false;
  }

  if (input.spaceId === null || input.venueId === null || input.configRevision === null) return false;

  const storage = storageAvailable();
  if (storage === null) return false;

  const base = input.baseObjects === undefined ? undefined : baseDelta(input.baseObjects, input.objects);
  const sentUnder = input.identities ?? new Map<string, string>();
  const identities = input.objects.flatMap((object): [string, string][] => {
    const identity = sentUnder.get(object.id);
    return identity === undefined ? [] : [[object.id, identity]];
  });
  const putBacks = input.objects.flatMap((object): [string, string, boolean][] => {
    const putBack = input.putBacks?.get(object.id);
    return putBack === undefined ? [] : [[object.id, putBack.mark, putBack.untouched !== null && putBack.unsaved.length === 0 && sameObjectState(putBack.untouched, object)]];
  });
  const draft: AnonymousPlannerDraft = {
    version: DRAFT_VERSION,
    configId: input.configId,
    spaceId: input.spaceId,
    venueId: input.venueId,
    baseRevision: input.configRevision,
    updatedAtMs: input.editedAtMs ?? Date.now(),
    keptAtMs: Date.now(),
    hasUnsavedLocalChanges: true,
    ownerUserId: owner,
    ...(writer === undefined ? {} : { writerPageId: writer }),
    ...(base === undefined ? {} : { base }),
    ...(input.notesIncluded === true ? { notesIncluded: true } : {}),
    objects: [...input.objects],
    ...(identities.length === 0 ? {} : { identities }),
    ...(putBacks.length === 0 ? {} : { putBacks }),
  };

  try {
    storage.setItem(key, JSON.stringify(draft));
    return true;
  } catch {
    // Quota/private-mode failures leave the live editor untouched, and the
    // work is honestly not kept on this device.
    return false;
  }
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

  const owner = expected.ownerUserId ?? null;
  const key = draftKey(configId, owner);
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
  const expired = Date.now() - (draft.keptAtMs ?? draft.updatedAtMs) > MAX_PLANNER_DRAFT_AGE_MS;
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
