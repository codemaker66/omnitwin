/**
 * The planner's kit: keeping the guest list on the planner's own device.
 *
 * This is the only code that touches browser storage for guests' names. The
 * list is stored under its plan id and never sent anywhere. Every storage call
 * is guarded: a refusal or a stored value that is not a list becomes one of the
 * fixed kinds below. Nothing here puts a guest's text, or any stored value, into
 * a thrown value or into anything it returns other than the list itself.
 */

import { openCache, type CacheHandle, type StoredValue } from "../idb-cache.js";
import { GuestListSchema, deleteAfter, keptByLaterKit, removedFromWhenUnreadable, repairGuestList, type GuestList } from "./model.js";
import type { NormalizedPhotoType } from "./photo-normalize.js";

export const GUEST_LIST_DB = "venviewer-guest-lists";
export const GUEST_LIST_STORE = "lists";
export const GUEST_PHOTOS_DB = "venviewer-guest-photos";
export const GUEST_PHOTOS_STORE = "photos";
/**
 * A portrait stored this recently is kept by a tidy-up even when no stored list uses it: another tab may
 * have attached it a moment ago and not yet saved the list that names it.
 */
export const PORTRAIT_PRUNE_GRACE_MS = 60 * 60 * 1000;

/**
 * How long a plan's mark of erasure is kept once the plan has no stored list: thirty days. It holds no
 * picture and no name. While a list is stored for the plan the mark stays: the tabs on that list hold it
 * as their view, and a mark gone would read to them as another Delete. A tab left open (or frozen) on an
 * erased list, with no list stored since, outlives the mark only if it stays so for more than thirty days;
 * until then that tab stores no portrait for the erased list.
 */
export const ERASE_MARK_LIFE_MS = 30 * 24 * 60 * 60 * 1000;

/** One normalized portrait kept strictly on this device, keyed by `${planId}:${photoId}`. */
export interface GuestPhotoRecord {
  readonly bytes: Uint8Array;
  readonly contentType: NormalizedPhotoType;
}

/** What became of a portrait handed to the store for keeping. */
export type PhotoPutOutcome = "kept" | "not-kept" | "erased";

/** A plan's mark of erasure as read with a list: the mark's id, or null when there is none. */
export type ListView = string | null;

export interface GuestPhotoStore {
  /**
   * Reads the plan's mark of erasure as it stands now: its id, or null when there is none; undefined
   * when it cannot be read. Records nothing. The list store reads it with each read or save of the list,
   * and the page takes it as its view only as it takes up that list.
   */
  readView(planId: string): Promise<ListView | undefined>;
  /**
   * Takes `view` as this tab's view of `planId`'s list. The page calls it, through the list store,
   * as it takes up the list that view was read with, and nothing else moves it: not a read the page
   * throws away, nor an erase or a sweep. Undefined: where the list stands is not known here, and its
   * portraits are kept for the visit only.
   */
  adoptView(planId: string, view: ListView | undefined): void;
  /** This tab's view of `planId`'s list, as the page last took it up; undefined when it has none. */
  viewOf(planId: string): ListView | undefined;
  /**
   * Stores a portrait for the list as `view` saw it: an attach takes the view as it begins. The
   * portrait is written only while the plan's mark of erasure is still that view, read in the same step
   * of the store as the write, so once the delete's mark is written, nothing begun for the deleted list
   * is stored in any tab, whatever the clocks say. "erased" means that guard refused: nothing was
   * written. With no view, nothing is stored and the answer is "not-kept": the portrait is kept for the
   * visit only. After any erase of its plan under way here, so it never lands inside one.
   */
  putForList(planId: string, photoId: string, record: GuestPhotoRecord, view: ListView | undefined): Promise<PhotoPutOutcome>;
  get(planId: string, photoId: string): Promise<GuestPhotoRecord | null>;
  remove(planId: string, photoId: string): Promise<void>;
  /**
   * Marks a portrait as no longer named by its list, now. A tidy-up keeps it for the grace counted from
   * this moment, so Undo in any tab can still bring it back. The mark holds no picture. It is written
   * after any erase of its plan under way here and only while the portrait is stored, but an erase
   * that lands between that read and the write can leave it behind: a mark whose portrait has gone is
   * dropped by the next tidy-up.
   */
  release(planId: string, photoId: string): Promise<void>;
  /**
   * A delete's first step: removes every portrait of `planId`, and every mark, once the puts already
   * under way here have landed. A delete needs no room, so it works even with storage full. Resolves
   * false when the store refused them, and the list is then left as it is.
   */
  clearPlan(planId: string): Promise<boolean>;
  /**
   * A delete's last step, once the list itself has gone: removes the plan's portraits again and leaves
   * a new mark of erasure, in one step, so anything stored since the first step goes with them. The
   * mark refuses, in every tab, portraits begun for a view taken before it. It moves no tab's view.
   * Resolves whether the portraits are gone. A mark that cannot be written (storage full) does not stop
   * the delete, but then no other tab is refused by it, and a portrait one stores meanwhile is kept until
   * that tab finds the list removed: at its next read of the list when no other list is stored by then,
   * or at its next save when the stored list's count shows the removal. Otherwise it stays until the list
   * page next opens the plan afresh, once its hour's grace has passed.
   */
  erasePlan(planId: string): Promise<boolean>;
  /**
   * Removes any portrait of `planId` whose id is not in `keepPhotoIds`. With `keepStoredSinceMs`, one
   * stored or released at or after that moment (or at a moment that cannot be read) is kept as well.
   */
  prunePlan(planId: string, keepPhotoIds: ReadonlySet<string>, keepStoredSinceMs?: number): Promise<void>;
  /**
   * Removes any portrait whose plan id is not in `keptPlanIds`. With `keepStoredSinceMs`, one stored at
   * or after that moment (or at a moment that cannot be read) is kept: its list may not be saved yet.
   * A mark of erasure goes only once its plan has no stored list (its id is not in `keptPlanIds`) and it
   * was stored before `keepMarksSinceMs` (never when that is not given).
   */
  sweepOrphans(keptPlanIds: ReadonlySet<string>, keepStoredSinceMs?: number, keepMarksSinceMs?: number): Promise<void>;
}

/** A portrait's mark of release is kept beside it, under its key and this. */
const RELEASED = "#released";

/** A plan's mark of erasure is kept outside the plan's own keys, so its range delete leaves it standing. */
const ERASED_PREFIX = "#erased:";

function erasedKey(planId: string): string {
  return `${ERASED_PREFIX}${planId}`;
}

/** A mark of erasure's identity: its own id, or when it was stored if it has none; null for no mark. */
function markId(mark: StoredValue<unknown> | null): string | null {
  if (mark === null) return null;
  const value = mark.value as { readonly nonce?: unknown } | null;
  return value !== null && typeof value === "object" && typeof value.nonce === "string" ? value.nonce : mark.storedAt;
}

export function photoRecordKey(planId: string, photoId: string): string {
  return `${planId}:${photoId}`;
}

function isPhotoRecord(value: unknown): value is GuestPhotoRecord {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { bytes?: unknown; contentType?: unknown };
  const validBytes = candidate.bytes instanceof Uint8Array && candidate.bytes.byteLength > 0;
  const validType = candidate.contentType === "image/webp" || candidate.contentType === "image/jpeg";
  return validBytes && validType;
}

/** Fails safe: a moment at or after the cutoff, or one that cannot be read, counts as recent. */
function storedSince(storedAt: string, cutoffMs: number | undefined): boolean {
  return cutoffMs !== undefined && !(Date.parse(storedAt) < cutoffMs);
}

export interface GuestPhotoStoreOptions {
  /** False when the store's database cannot exist yet: there is then no mark to read, and none is opened to read it. */
  readonly markReadable?: () => Promise<boolean>;
}

export function createGuestPhotoStore(handle: CacheHandle<unknown>, options: GuestPhotoStoreOptions = {}): GuestPhotoStore {
  /** This tab's view of each plan's list: the mark of erasure the page last took up with it, null for none. */
  const seen = new Map<string, string | null>();
  /** Puts under way, by plan: an erase waits for those that began before it, so none lands after it. */
  const putsUnderWay = new Map<string, Set<Promise<unknown>>>();
  const track = (planId: string, work: Promise<unknown>): void => {
    const underWay = putsUnderWay.get(planId) ?? new Set<Promise<unknown>>();
    underWay.add(work);
    putsUnderWay.set(planId, underWay);
    const settle = (): void => {
      underWay.delete(work);
      if (underWay.size === 0 && putsUnderWay.get(planId) === underWay) putsUnderWay.delete(planId);
    };
    void work.then(settle, settle);
  };
  /** The erase under way, by plan: a put that begins during it waits for it, so it never lands inside it. */
  const erasesUnderWay = new Map<string, Promise<boolean>>();

  return {
    async readView(planId) {
      try {
        if (options.markReadable !== undefined && !(await options.markReadable())) return null;
        return markId(await handle.get(erasedKey(planId)));
      } catch {
        // Unread: where the list stands is not known here.
        return undefined;
      }
    },
    adoptView(planId, view) {
      if (view === undefined) seen.delete(planId);
      else seen.set(planId, view);
    },
    viewOf(planId) {
      return seen.get(planId);
    },
    putForList(planId, photoId, record, view) {
      if (!isPhotoRecord(record)) return Promise.resolve("not-kept");
      const erase = erasesUnderWay.get(planId);
      const work = (async (): Promise<PhotoPutOutcome> => {
        if (erase !== undefined) await erase;
        // Where the list stands is not known here: nothing is stored, and the portrait is kept for the visit.
        if (view === undefined) return "not-kept";
        try {
          const key = photoRecordKey(planId, photoId);
          const wrote = await handle.putUnless(key, record, erasedKey(planId), (mark) => markId(mark) !== view);
          if (!wrote) return "erased";
          const back = await handle.get(key);
          return back !== null && isPhotoRecord(back.value) ? "kept" : "not-kept";
        } catch {
          return "not-kept";
        }
      })();
      track(planId, work);
      return work;
    },
    async get(planId, photoId) {
      try {
        const stored = await handle.get(photoRecordKey(planId, photoId));
        return stored !== null && isPhotoRecord(stored.value) ? stored.value : null;
      } catch {
        return null;
      }
    },
    async remove(planId, photoId) {
      try {
        await handle.delete(photoRecordKey(planId, photoId));
      } catch {
        // Storage refused: nothing further to remove.
      }
    },
    async release(planId, photoId) {
      // After any erase of its plan under way here, and only while the portrait is stored. An erase that lands
      // between the read and the write can leave the mark behind; the next tidy-up drops it.
      const erase = erasesUnderWay.get(planId);
      if (erase !== undefined) await erase;
      try {
        const key = photoRecordKey(planId, photoId);
        if ((await handle.get(key)) === null) return;
        await handle.put(`${key}${RELEASED}`, { released: true });
      } catch {
        // Not marked: the portrait keeps only the grace counted from when it was stored.
      }
    },
    async clearPlan(planId) {
      // Taken now, before anything waits: the puts that began before this delete land first, then go with the rest.
      await Promise.allSettled([...(putsUnderWay.get(planId) ?? [])]);
      try {
        await handle.deletePrefix(`${planId}:`);
        return true;
      } catch {
        return false;
      }
    },
    erasePlan(planId) {
      // Taken now, before anything waits: the puts that began before this erase land first, then go with the rest.
      const before = [...(putsUnderWay.get(planId) ?? [])];
      const work = (async (): Promise<boolean> => {
        await Promise.allSettled(before);
        const prefix = `${planId}:`;
        try {
          // The mark and the range again, in one step: anything stored since the first step goes with it.
          const nonce = crypto.randomUUID();
          await handle.deletePrefix(prefix, { key: erasedKey(planId), value: { erased: true, nonce } });
          return true;
        } catch {
          // Storage full: no mark could be left. The range alone needs no room.
          try {
            await handle.deletePrefix(prefix);
            return true;
          } catch {
            return false;
          }
        }
      })();
      erasesUnderWay.set(planId, work);
      const settle = (): void => {
        if (erasesUnderWay.get(planId) === work) erasesUnderWay.delete(planId);
      };
      void work.then(settle, settle);
      return work;
    },
    async prunePlan(planId, keepPhotoIds, keepStoredSinceMs) {
      try {
        const prefix = `${planId}:`;
        const rows = (await handle.list()).filter((row) => row.key.startsWith(prefix));
        const portraits = new Set(rows.filter((row) => !row.key.endsWith(RELEASED)).map((row) => row.key.slice(prefix.length)));
        const releasedLately = new Set<string>();
        for (const row of rows) {
          if (!row.key.endsWith(RELEASED)) continue;
          const photoId = row.key.slice(prefix.length, -RELEASED.length);
          // A mark goes once its portrait is named again or gone, or once its grace has passed.
          if (keepPhotoIds.has(photoId) || !portraits.has(photoId) || !storedSince(row.stored.storedAt, keepStoredSinceMs)) {
            await handle.delete(row.key);
          } else {
            releasedLately.add(photoId);
          }
        }
        for (const row of rows) {
          if (row.key.endsWith(RELEASED)) continue;
          const photoId = row.key.slice(prefix.length);
          if (keepPhotoIds.has(photoId) || releasedLately.has(photoId)) continue;
          if (storedSince(row.stored.storedAt, keepStoredSinceMs)) continue;
          await handle.delete(row.key);
        }
      } catch {
        // Best-effort tidy-up only.
      }
    },
    async sweepOrphans(keptPlanIds, keepStoredSinceMs, keepMarksSinceMs) {
      try {
        for (const row of await handle.list()) {
          if (row.key.startsWith(ERASED_PREFIX)) {
            // A mark holds no picture. It stays while its plan has a stored list, whose tabs hold it as their
            // view: a mark gone would read to them as another Delete.
            if (keptPlanIds.has(row.key.slice(ERASED_PREFIX.length))) continue;
            // Otherwise it is kept its thirty days, which only a tab left open (or frozen) longer outlives.
            if (keepMarksSinceMs === undefined || storedSince(row.stored.storedAt, keepMarksSinceMs)) continue;
            await handle.delete(row.key);
            continue;
          }
          const colon = row.key.indexOf(":");
          const planId = colon === -1 ? "" : row.key.slice(0, colon);
          if (planId !== "" && keptPlanIds.has(planId)) continue;
          // Stored lately, it may belong to a list not saved yet: it waits out its grace.
          if (storedSince(row.stored.storedAt, keepStoredSinceMs)) continue;
          await handle.delete(row.key);
        }
      } catch {
        // Best-effort tidy-up only.
      }
    },
  };
}

function noStoragePhotoStore(): GuestPhotoStore {
  return {
    readView: () => Promise.resolve(undefined),
    adoptView: () => undefined,
    viewOf: () => undefined,
    putForList: () => Promise.resolve("not-kept"),
    get: () => Promise.resolve(null),
    remove: () => Promise.resolve(),
    release: () => Promise.resolve(),
    clearPlan: () => Promise.resolve(true),
    erasePlan: () => Promise.resolve(true),
    prunePlan: () => Promise.resolve(),
    sweepOrphans: () => Promise.resolve(),
  };
}

let cachedPhotoStore: GuestPhotoStore | null = null;

async function photoDatabaseMayExist(): Promise<boolean> {
  if (typeof indexedDB === "undefined") return false;
  if (!("databases" in indexedDB)) return true;
  try {
    const known = await indexedDB.databases();
    return known.some((database) => database.name === GUEST_PHOTOS_DB);
  } catch {
    return true;
  }
}

/**
 * The portrait store over the device's database, which `handle` opens (and so makes) on first use.
 * `databaseMayExist` is asked first wherever there may be nothing to find: a read, a tidy-up and a
 * delete's first step open nothing while it answers false. A portrait's write opens the database, and
 * so does a delete's mark of erasure, which holds no picture and no name.
 */
export function createDevicePhotoStore(handle: CacheHandle<unknown>, databaseMayExist: () => Promise<boolean>): GuestPhotoStore {
  const inner = createGuestPhotoStore(handle, { markReadable: databaseMayExist });
  return {
    readView: (planId) => inner.readView(planId),
    adoptView: (planId, view) => { inner.adoptView(planId, view); },
    viewOf: (planId) => inner.viewOf(planId),
    putForList: (planId, photoId, record, view) => inner.putForList(planId, photoId, record, view),
    get: async (planId, photoId) => ((await databaseMayExist()) ? inner.get(planId, photoId) : null),
    remove: async (planId, photoId) => {
      if (await databaseMayExist()) await inner.remove(planId, photoId);
    },
    release: async (planId, photoId) => {
      if (await databaseMayExist()) await inner.release(planId, photoId);
    },
    clearPlan: async (planId) => ((await databaseMayExist()) ? inner.clearPlan(planId) : true),
    // Always, even on a device that has stored no portrait: without the mark, a tab still showing the
    // deleted list could store the first.
    erasePlan: (planId) => inner.erasePlan(planId),
    prunePlan: async (planId, keepPhotoIds, keepStoredSinceMs) => {
      if (await databaseMayExist()) await inner.prunePlan(planId, keepPhotoIds, keepStoredSinceMs);
    },
    sweepOrphans: async (keptPlanIds, keepStoredSinceMs, keepMarksSinceMs) => {
      if (await databaseMayExist()) await inner.sweepOrphans(keptPlanIds, keepStoredSinceMs, keepMarksSinceMs);
    },
  };
}

/**
 * The device portrait store, made once. It never opens a network connection. In a browser that cannot
 * list its databases, a tidy-up opens (and so makes) the empty database.
 */
export function guestPhotoStore(): GuestPhotoStore {
  if (cachedPhotoStore !== null) return cachedPhotoStore;
  cachedPhotoStore = typeof indexedDB === "undefined"
    ? noStoragePhotoStore()
    : createDevicePhotoStore(openCache<unknown>({ dbName: GUEST_PHOTOS_DB, storeName: GUEST_PHOTOS_STORE }), photoDatabaseMayExist);
  return cachedPhotoStore;
}

/**
 * `view`, where a portrait store is kept: the plan's mark of erasure as read with this list, for the
 * page to take as its view as it takes the list up (undefined when the mark could not be read).
 */
export type Opened =
  | { readonly kind: "ready"; readonly list: GuestList; readonly repaired: number; readonly view?: ListView }
  | { readonly kind: "new"; readonly view?: ListView }
  /** Something is stored for this plan but it is not a valid list; it is left in place. */
  | { readonly kind: "unreadable" }
  /** Storage refused the read; a list may be stored that was not seen. Work in memory only. */
  | { readonly kind: "not-kept" }
  /** This browser has no storage for a list (no IndexedDB): nothing is kept here, or can be. */
  | { readonly kind: "no-storage" };

/**
 * What tells one stored copy of a list from every other: the count of saves
 * that made it and the time its writer gave it. Two copies are the same copy
 * only when both are equal. Nothing asks which of two copies is the newer, so
 * a clock that is wrong, or that steps back, cannot hide a change.
 */
export interface Stamp {
  readonly revision: number;
  readonly updatedAt: string;
}

export function stampOf(list: GuestList): Stamp {
  return { revision: list.revision, updatedAt: list.updatedAt };
}

export function sameStamp(a: Stamp, b: Stamp): boolean {
  return a.revision === b.revision && a.updatedAt === b.updatedAt;
}

/** The paper's record on a list: the number of its last printed sheet, when that was, and whether the list has changed since. */
export interface PaperRecord {
  readonly paperVersion: number;
  readonly printedAt: string | null;
  readonly changedSincePrint: boolean;
}

/**
 * Whether the print recorded on another tab's copy (`theirs`) is of a sheet
 * that the print recorded on this list (`ours`) does not account for: a larger
 * number, or the same number printed at another moment, which is another sheet
 * under that number. A copy never printed has no sheet.
 */
export function anotherSheet(
  theirs: Pick<PaperRecord, "paperVersion" | "printedAt">,
  ours: Pick<PaperRecord, "paperVersion" | "printedAt">,
): boolean {
  if (theirs.paperVersion !== ours.paperVersion) return theirs.paperVersion > ours.paperVersion;
  return theirs.paperVersion > 0 && theirs.printedAt !== ours.printedAt;
}

/**
 * `view`, on an answer the page takes up and where a portrait store is kept: the plan's mark of
 * erasure, for the page to take with the list it answers for. It is the mark as the save read it
 * before it read the stored list, as `open` answers, so a Delete that lands after that read (only a
 * save without the cross-tab lock can meet one) leaves the page a view that refuses that list's
 * portraits, and its next save finds the list removed. With no list stored, it is the mark as it
 * stands after the read, as with `open`.
 */
export type Saved =
  /** Written over nothing, or over the very copy the caller had loaded. */
  | { readonly kind: "saved"; readonly stamp: Stamp; readonly paper?: PaperRecord; readonly view?: ListView }
  /**
   * Written over a stored copy the caller had not loaded (another tab's), or
   * over a value that was not a list. `paper` is there when that copy had been
   * printed under a larger number than the caller's list, or under the same
   * number at another moment: the record written in its place, for the caller
   * to take up.
   */
  | { readonly kind: "saved-over-other"; readonly stamp: Stamp; readonly paper?: PaperRecord; readonly view?: ListView }
  /**
   * The copy the caller had loaded was removed since, and nothing was
   * written, so a removed list is never written back. Either nothing is stored
   * now (deleted in another tab, or the browser's stored data was cleared), or
   * `list` is: another tab's list, started after that removal, as `open` would
   * return it, for the caller to take up in its place.
   */
  | { readonly kind: "removed-elsewhere"; readonly view?: ListView; readonly list?: GuestList }
  /**
   * Asked to give way, and a valid stored copy was not the one the caller had
   * loaded: nothing was written. `list` is that copy, as `open` would return it.
   */
  | { readonly kind: "other-kept"; readonly list: GuestList; readonly view?: ListView }
  /** Another tab was at work on the lists and did not finish in time: nothing was written, and the save can be tried again. */
  | { readonly kind: "busy" }
  /**
   * Nothing was kept: storage refused, the list is not one `open` would
   * accept, or what is stored was kept by a later version of the kit and is
   * never written over.
   */
  | { readonly kind: "not-kept" };

export interface SaveOptions {
  /**
   * Give way to another tab: when a valid stored copy is not the one the
   * caller loaded, write nothing and answer with that copy. For a change that
   * must never cost another tab its list, such as the record of a print.
   */
  readonly yieldToOther?: boolean;
}

export interface GuestListStore {
  open(planId: string): Promise<Opened>;
  /**
   * Stores the list as given (`updatedAt` is the caller's) but for its
   * `revision`, which is counted here: one more than the larger of the stored
   * copy's and the loaded copy's. `loaded` is the stamp of the copy the caller
   * last opened or saved, or null if none. A stored copy that is not that copy
   * is still replaced, and the answer says so, so the page can say so, unless
   * the caller asked to give way to it. The answer carries the stamp written:
   * the caller's next `loaded`. When nothing is stored and the caller had
   * loaded a copy, nothing is written. Nor is anything written, or given way
   * to, when the copy the caller loaded was removed since and another list is
   * stored now (a save held across another tab's Delete and that tab's new
   * list): the answer is "removed-elsewhere", with the list stored now. A
   * caller that loaded no copy has none that could have been removed, so its
   * list is written over another's as above. Nor is anything written over a
   * list kept by a later version of the kit: the answer is then "not-kept".
   *
   * The paper's version never goes down on the device. When another tab's
   * copy had been printed under a larger number than the list being saved, or
   * under the same number at another moment (another sheet under that
   * number), that number and its print day are written with the list, marked
   * changed since that print. So the next print takes the next number, and no
   * later sheet is given a number a sheet has carried. Two sheets printed in
   * the same moment by two tabs can still share one: see the paper page.
   */
  save(list: GuestList, loaded: Stamp | null, opts?: SaveOptions): Promise<Saved>;
  /**
   * Removes a plan's list and its portraits. With `asked`, the stamp of the copy
   * the person was asked about (null: they were shown none that is stored), it
   * removes that copy and no other: what is stored is compared in the same turn
   * of the cross-tab lock as it is removed, so a list another tab kept while
   * this one waited for its turn stays, with its portraits.
   */
  erase(planId: string, asked?: Stamp | null): Promise<void>;
  /**
   * Removes what is stored for a plan only while it still cannot be read as a
   * list, compared and deleted in one step of the store. A list is never
   * removed by it, so one another tab has stored there since is left alone;
   * nor is a list kept by a later version of the kit.
   */
  eraseUnreadable(planId: string): Promise<void>;
  /**
   * Removes lists past their delete-after day; answers the plan ids of the
   * lists it removed. Each is removed only while it is still the very copy
   * this sweep read, compared and deleted in one step of the store: a list
   * another tab has saved since is left, and is not answered as removed.
   */
  sweep(nowMs: number): Promise<readonly string[]>;
  /**
   * Takes `view` (from `open` or `save`) as this tab's view of the plan's list, where a portrait
   * store is kept. The page calls it only as it takes up the list that view was read with.
   */
  adoptView(planId: string, view: ListView | undefined): void;
  /**
   * Removes these portraits of a plan from the device: those a list taken up as removed named. Never one
   * the list stored now names, read in the same turn of the cross-tab lock as the removal: an answer that
   * took a live list for removed costs it no portrait. When the lock is not had in time, or what is stored
   * cannot be read as a list, nothing is removed, and the tidy-up decides.
   */
  forgetPortraits(planId: string, photoIds: ReadonlySet<string>): Promise<void>;
}

/**
 * Runs a piece of work alone: nothing else that asks through the same lock
 * runs until it has finished. A save reads, writes and reads back in three
 * steps of the store, so without this another tab's delete could land between
 * them and its names be written back. The work is told whether it runs holding the
 * browser's lock (`guarded`), or without one, in a browser that gives none.
 */
export type Exclusive = <T>(work: (guarded: boolean) => Promise<T>) => Promise<Alone<T>>;

/** What became of work asked to run alone: it ran, or another tab held the lock too long and it was not started. */
export type Alone<T> = { readonly ran: true; readonly value: T } | { readonly ran: false };

/** The one name every tab asks the browser's lock by. It says nothing of any plan or guest. */
const LOCK_NAME = "venviewer-guest-lists";

/** How long a save, a delete or a sweep waits for another tab to let the lock go. */
export const LOCK_WAIT_MS = 2_000;

/**
 * One at a time across every tab of this browser, by the browser's own lock
 * (the Web Locks API). The lock is held only while the store's own steps run,
 * never across anything a person waits on. The wait for it is bounded: when
 * another tab still holds it after that, the work is not started at all, for
 * work done without the lock is how a deleted list came back.
 *
 * A request the browser rejects with no grant, before the bound, is asked
 * once more, with a bound of its own: a browser can drop one pending request
 * (WebKit drops them when it suspends a page) and grant the next. Only a
 * browser that refuses twice does the work unguarded, as does one without the
 * lock, and as every browser did before. Why a request was rejected is never
 * looked at.
 */
const acrossTabs: Exclusive = async <T>(work: (guarded: boolean) => Promise<T>): Promise<Alone<T>> => {
  // Typed as always present, but an older browser has no `locks`, or has it empty.
  const locks = typeof navigator === "undefined" ? undefined : (navigator.locks as LockManager | null | undefined);
  if (locks === undefined || locks === null) return { ran: true, value: await work(false) };
  const asked: { work: Promise<T> | null; gaveUp: boolean } = { work: null, gaveUp: false };
  /** One request for the lock, with a signal and a bound of its own. Resolves once the request has ended, whichever way. */
  const ask = async (): Promise<void> => {
    const waiting = new AbortController();
    const bound = setTimeout(() => {
      asked.gaveUp = true;
      waiting.abort();
    }, LOCK_WAIT_MS);
    // The lock is held until the work has settled, whichever way it settles.
    const run = (): Promise<void> => {
      clearTimeout(bound);
      // Started inside a promise: work that threw as it started would reject that promise, and
      // so count as started. It can never be started a second time below.
      asked.work = (async () => work(true))();
      return asked.work.then(() => undefined, () => undefined);
    };
    try {
      await locks.request(LOCK_NAME, { signal: waiting.signal }, run);
    } catch {
      // Not granted in time, or dropped, or refused: settled below.
    } finally {
      clearTimeout(bound);
    }
  };
  await ask();
  // Neither granted nor waited out: the browser dropped the request. No work was started, so it is asked once more.
  if (asked.work === null && !asked.gaveUp) await ask();
  if (asked.work !== null) return { ran: true, value: await asked.work };
  if (asked.gaveUp) return { ran: false };
  // Refused twice: this browser gives no lock.
  return { ran: true, value: await work(false) };
};

export function createGuestListStore(
  handle: CacheHandle<unknown>,
  exclusive: Exclusive = acrossTabs,
  photos?: GuestPhotoStore,
): GuestListStore {
  async function open(planId: string): Promise<Opened> {
    try {
      // Where the plan's erasure stands is read before the list, and a delete leaves its mark only once
      // the list has gone: a list read after the mark is never one the mark has erased. Nothing is
      // recorded here; the page takes the view as it takes the list up.
      const before = photos === undefined ? undefined : await photos.readView(planId);
      const stored = await handle.get(planId);
      if (stored === null) {
        // No list to protect: the mark as it stands after the read is as safe to take, and a list started
        // now is not refused for a delete that had already taken the last.
        return photos === undefined ? { kind: "new" } : { kind: "new", view: await photos.readView(planId) };
      }
      const parsed = GuestListSchema.safeParse(stored.value);
      if (!parsed.success) return { kind: "unreadable" };
      const repaired = repairGuestList(parsed.data);
      return photos === undefined
        ? { kind: "ready", list: repaired.list, repaired: repaired.unseated }
        : { kind: "ready", list: repaired.list, repaired: repaired.unseated, view: before };
    } catch {
      return { kind: "not-kept" };
    }
  }

  /**
   * Whether the copy of the list a tab loaded has been removed since, now that another list is stored.
   * A tab that loaded no copy has none that could have been removed: its list is the person's, typed
   * here, and is kept. Otherwise it is known by the plan's mark of erasure: a Delete or a sweep leaves a
   * new mark only once the list has gone, and no mark is taken away while its plan has a stored list, so
   * a mark that is no longer the one the page took up with its list says that list was removed. That mark
   * is read here, after the stored list, so a Delete that landed before the list was read is seen; the
   * view the save's answer carries is the one read before the list. When the
   * mark could not be written (storage full), or the tab holds no view, or the mark cannot be read, it is
   * known only under the cross-tab lock, by the stored list's count: every save counts one more than the
   * larger of the stored copy's and its own loaded copy's, so while every save holds the lock a later
   * copy of the list this tab loaded counts higher, and a stored copy that does not was started after a
   * removal. A save made without the lock can land out of turn and count lower, so a save without it
   * does not read the count; and one made without it in another tab can still make the count read a
   * live list as removed here. That answer costs the live list no portrait: `forgetPortraits` never
   * removes one the list stored now names.
   */
  async function removedSince(planId: string, stored: GuestList, loaded: Stamp | null, guarded: boolean): Promise<boolean> {
    if (loaded === null) return false;
    if (photos !== undefined) {
      const view = photos.viewOf(planId);
      if (view !== undefined) {
        const mark = await photos.readView(planId);
        if (mark !== undefined && mark !== view) return true;
      }
    }
    return guarded && stored.revision <= loaded.revision;
  }

  async function save(list: GuestList, loaded: Stamp | null, opts: SaveOptions | undefined, guarded: boolean): Promise<Saved> {
    // A list that open would refuse is never written; the stored copy stays as it was.
    const checked = GuestListSchema.safeParse(list);
    if (!checked.success) return { kind: "not-kept" };
    try {
      // Where the plan's erasure stands is read before the stored list, as `open` reads it: a list read
      // after the mark is never one the mark has erased. That mark goes with any list the answer carries,
      // and with this list once written, so a Delete landing after this read (only a save without the
      // lock can meet one) leaves the page a view that refuses the list's portraits.
      const before = photos === undefined ? undefined : await photos.readView(checked.data.planId);
      const stored = await handle.get(checked.data.planId);
      // A list kept by a later version of the kit, which this one cannot read, is never written over.
      if (stored !== null && keptByLaterKit(stored.value)) return { kind: "not-kept" };
      // The copy the caller loaded is gone: it was removed, and is not written back. The page takes the
      // removal up with an empty list, and the mark as it stands now: no list goes with it, so, as when
      // `open` finds none, the mark after the read is as safe to take.
      if (stored === null && loaded !== null) {
        return photos === undefined ? { kind: "removed-elsewhere" } : { kind: "removed-elsewhere", view: await photos.readView(checked.data.planId) };
      }
      // What is stored is another's unless it is the very copy the caller loaded.
      // A stored value that is not a list is another's too; it is replaced.
      let anothers = false;
      let storedRevision = 0;
      /** Another tab's print record, when its sheet went out under a larger number than this list's, or under the same number at another moment. */
      let carried: PaperRecord | null = null;
      if (stored !== null) {
        const parsed = GuestListSchema.safeParse(stored.value);
        if (parsed.success) storedRevision = parsed.data.revision;
        anothers = !(parsed.success && loaded !== null && sameStamp(stampOf(parsed.data), loaded));
        // The copy this tab loaded was removed since, and the list stored now is another one, started
        // after the removal: this tab's list is not written over it, nor does it give way to it. The page
        // takes that list up in place of the removed one, and with it the mark as it stood before that list
        // was read, and a change it made goes with the removed list.
        if (anothers && parsed.success && (await removedSince(checked.data.planId, parsed.data, loaded, guarded))) {
          const startedThere = repairGuestList(parsed.data).list;
          return photos === undefined
            ? { kind: "removed-elsewhere", list: startedThere }
            : { kind: "removed-elsewhere", list: startedThere, view: before };
        }
        // Asked to give way: another's valid copy stands, and nothing is written.
        if (anothers && parsed.success && opts?.yieldToOther === true) {
          // The page takes the other copy up, and with it the mark as it stood before that copy was read.
          const theirs = repairGuestList(parsed.data).list;
          return photos === undefined ? { kind: "other-kept", list: theirs } : { kind: "other-kept", list: theirs, view: before };
        }
        if (anothers && parsed.success && anotherSheet(parsed.data, checked.data)) {
          // Their sheet is out under that number, and it was not this list: changed since that print.
          carried = { paperVersion: parsed.data.paperVersion, printedAt: parsed.data.printedAt, changedSincePrint: true };
        }
      }
      const toStore: GuestList = {
        ...checked.data,
        ...(carried ?? {}),
        revision: Math.max(storedRevision, loaded?.revision ?? 0) + 1,
      };
      const stamp = stampOf(toStore);
      await handle.put(toStore.planId, toStore);
      // Read back: put resolves before the browser commits, so a quota failure would otherwise pass as "saved".
      const back = await handle.get(toStore.planId);
      if (back === null) return { kind: "not-kept" };
      const kept = GuestListSchema.safeParse(back.value);
      if (!kept.success || !sameStamp(stampOf(kept.data), stamp)) return { kind: "not-kept" };
      const kind = anothers ? "saved-over-other" : "saved";
      // The list the page shows is now the stored one: it takes the mark as it stood before the save read
      // the stored list, so a Delete of this list after its read-back leaves a view that refuses it.
      const paper = carried === null ? {} : { paper: carried };
      return photos === undefined ? { kind, stamp, ...paper } : { kind, stamp, ...paper, view: before };
    } catch {
      return { kind: "not-kept" };
    }
  }

  /**
   * Removes the portraits a list taken up as removed named, but never one the list stored now names: a
   * removal that was not one (a live list read as removed) costs that list no picture. In a true removal
   * this keeps nothing back, for the list started since has portraits of its own, under new ids.
   */
  async function forget(planId: string, photoIds: ReadonlySet<string>): Promise<void> {
    if (photos === undefined || photoIds.size === 0) return;
    let named: ReadonlySet<string>;
    try {
      const stored = await handle.get(planId);
      if (stored === null) {
        named = new Set<string>();
      } else {
        // What is stored cannot be read as a list here, and may name them: the tidy-up decides.
        if (keptByLaterKit(stored.value)) return;
        const parsed = GuestListSchema.safeParse(stored.value);
        if (!parsed.success) return;
        named = new Set(parsed.data.guests.flatMap((guest) => (guest.photoId !== undefined && guest.photoId !== null ? [guest.photoId] : [])));
      }
    } catch {
      // The list stored now could not be read: nothing is removed, and the tidy-up decides.
      return;
    }
    for (const photoId of photoIds) {
      if (!named.has(photoId)) await photos.remove(planId, photoId);
    }
  }

  async function erase(planId: string, asked: Stamp | null | undefined): Promise<void> {
    try {
      if (asked !== undefined) {
        const stored = await handle.get(planId);
        const parsed = stored === null ? null : GuestListSchema.safeParse(stored.value);
        if (parsed !== null && !(parsed.success && asked !== null && sameStamp(stampOf(parsed.data), asked))) return;
      }
      // The portraits first. When the store refuses them, the list stays too, and the page reads it
      // back and says it was not deleted: a list never goes while its pictures stay behind.
      if (photos !== undefined && !(await photos.clearPlan(planId))) return;
      await handle.delete(planId);
      // The mark only once the list has gone, so a tab that reads it reads no list after it.
      if (photos !== undefined) await photos.erasePlan(planId);
    } catch {
      // Storage refused: there is nothing more to do for this plan here.
    }
  }

  async function eraseUnreadable(planId: string): Promise<void> {
    try {
      // A list kept by a later version of the kit cannot be read here either, and is not removed for
      // it; nor are its portraits. A value that is no list goes, and its plan's portraits with it, first.
      const stored = await handle.get(planId);
      if (stored === null || keptByLaterKit(stored.value) || GuestListSchema.safeParse(stored.value).success) return;
      if (photos !== undefined && !(await photos.clearPlan(planId))) return;
      const gone = await handle.deleteIf(planId, (kept) => !keptByLaterKit(kept.value) && !GuestListSchema.safeParse(kept.value).success);
      if (gone && photos !== undefined) await photos.erasePlan(planId);
    } catch {
      // Storage refused: what is stored stays as it was.
    }
  }

  async function sweep(nowMs: number): Promise<readonly string[]> {
    const removed: string[] = [];
    try {
      const rows = await handle.list();
      for (const row of rows) {
        const parsed = GuestListSchema.safeParse(row.stored.value);
        try {
          // A value that cannot be read as a list still goes, so no name in it outlives the rule:
          // by the longer of the two periods, counted from when it was last stored.
          const removeFrom = parsed.success
            ? Date.parse(`${deleteAfter(parsed.data).dateIso}T00:00:00.000Z`)
            : removedFromWhenUnreadable(row.stored.storedAt);
          // Fails safe: a removal moment that cannot be read never removes a list.
          if (!(nowMs >= removeFrom)) continue;
          // Removed only while it is still the very entry read above, compared and deleted in one
          // step of the store: the same copy of the list, or the same value that cannot be read,
          // stored at the same time. What another tab has stored since is not past its day on the
          // strength of this read, and stays.
          const read = parsed.success ? stampOf(parsed.data) : null;
          const gone = await handle.deleteIf(row.key, (now) => {
            const again = GuestListSchema.safeParse(now.value);
            if (read === null) return !again.success && now.storedAt === row.stored.storedAt;
            return again.success && sameStamp(stampOf(again.data), read);
          });
          // A list is kept under its plan's id. Only one seen to go is answered as removed.
          if (gone) {
            removed.push(row.key);
            if (photos !== undefined) await photos.erasePlan(row.key);
          }
        } catch {
          // This one could not be worked out or removed; carry on with the rest.
        }
      }
      if (photos !== undefined) {
        const remaining = await handle.list();
        // A portrait stored within the grace may belong to a list another tab has not saved yet.
        await photos.sweepOrphans(new Set(remaining.map((row) => row.key)), nowMs - PORTRAIT_PRUNE_GRACE_MS, nowMs - ERASE_MARK_LIFE_MS);
      }
    } catch {
      // The lists could not be read: nothing was removed.
    }
    return removed;
  }

  // A save (its read, its write and its read-back), a delete, a sweep and the removal of a removed
  // list's portraits each run alone, across every tab: a delete cannot land inside another tab's save,
  // nor one save inside another. When another tab holds the lock too long, nothing is done: the save
  // answers "busy", the delete leaves the list (the page reads back and says so), a value that cannot
  // be read stays where it is, the sweep removes nothing this time, and the portraits wait for the
  // tidy-up.
  return {
    open,
    adoptView: (planId, view) => {
      photos?.adoptView(planId, view);
    },
    forgetPortraits: async (planId, photoIds) => {
      // In one turn of the lock: no save lands between the read of the list stored now and the removal.
      await exclusive(() => forget(planId, photoIds));
    },
    save: async (list, loaded, opts) => {
      const alone = await exclusive((guarded) => save(list, loaded, opts, guarded));
      return alone.ran ? alone.value : { kind: "busy" };
    },
    erase: async (planId, asked) => {
      await exclusive(() => erase(planId, asked));
    },
    eraseUnreadable: async (planId) => {
      await exclusive(() => eraseUnreadable(planId));
    },
    sweep: async (nowMs) => {
      const alone = await exclusive(() => sweep(nowMs));
      return alone.ran ? alone.value : [];
    },
  };
}

/**
 * The store of a browser with no IndexedDB. Nothing can be stored, so nothing
 * stored can go unseen: it opens as "no-storage", which is not a read that
 * failed, and keeps nothing.
 */
function noStorageStore(): GuestListStore {
  return {
    open: () => Promise.resolve({ kind: "no-storage" }),
    save: () => Promise.resolve({ kind: "not-kept" }),
    erase: () => Promise.resolve(),
    eraseUnreadable: () => Promise.resolve(),
    sweep: () => Promise.resolve([]),
    adoptView: () => undefined,
    forgetPortraits: () => Promise.resolve(),
  };
}

let cachedStore: GuestListStore | null = null;

/** The device store, made once. Without IndexedDB it keeps nothing and says so. */
export function guestListStore(): GuestListStore {
  if (cachedStore !== null) return cachedStore;
  cachedStore = typeof indexedDB === "undefined"
    ? noStorageStore()
    : createGuestListStore(
      openCache<unknown>({ dbName: GUEST_LIST_DB, storeName: GUEST_LIST_STORE }),
      acrossTabs,
      guestPhotoStore(),
    );
  return cachedStore;
}

/**
 * Whether this browser may be keeping a guest list. False only when it is
 * known not to: there is no IndexedDB, or the browser lists its databases and
 * the kit's is not among them. Asking opens nothing, so it never makes the
 * database (using `guestListStore()` would). A browser that cannot list its
 * databases, or refuses to, may be keeping one.
 */
export async function guestListDatabaseMayExist(): Promise<boolean> {
  if (typeof indexedDB === "undefined") return false;
  // Typed as always present, but an older browser has no `databases`.
  if (!("databases" in indexedDB)) return true;
  try {
    const known = await indexedDB.databases();
    return known.some((database) => database.name === GUEST_LIST_DB || database.name === GUEST_PHOTOS_DB);
  } catch {
    return true;
  }
}
