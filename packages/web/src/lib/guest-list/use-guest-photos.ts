/**
 * Local-only object-URL manager for guest portraits kept on this device.
 *
 * Reads normalized portrait bytes from the device photo store, creates short-lived `blob:` URLs for
 * only the currently referenced photo ids, and revokes every URL when it is no longer referenced or
 * when the component unmounts. Nothing leaves this browser.
 *
 * Every attach belongs to the desk that started it. `stopAll`, pressed as a delete begins, and the
 * desk going away stop them: an attach looks before it prepares the picture and before it stores it,
 * and takes back a record it stored after the stop. A delete in another tab is met in the store
 * itself: an attach takes, as it begins, this tab's view of where its list stands (the mark of erasure
 * the page took up with the list it shows), and its portrait is stored only while that view still
 * holds, so once a delete's mark is written, nothing begun for the deleted list is stored. With no view
 * (where the list stands could not be read), a portrait is kept for the visit only.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { normalizeGuestPhoto, type CropAdjust, type PhotoRefusalReason } from "./photo-normalize.js";
import { guestPhotoStore, type GuestPhotoRecord, type GuestPhotoStore } from "./store.js";

export type PhotoSaveOutcome =
  | { readonly ok: true; readonly photoId: string; readonly kept: boolean }
  | { readonly ok: false; readonly reason: PhotoRefusalReason }
  /** The desk stopped its attaches (a delete began, or the page went): nothing was kept. */
  | { readonly ok: false; readonly reason: "stopped" };

const STOPPED: PhotoSaveOutcome = { ok: false, reason: "stopped" };

export interface GuestPhotosHandle {
  /** Local `blob:` URLs keyed by photoId. Never remote, never contains guest text. */
  readonly urls: ReadonlyMap<string, string>;
  /** Normalize an image file/blob, store it locally, and return its new photoId. */
  readonly attach: (input: Blob, adjust?: CropAdjust) => Promise<PhotoSaveOutcome>;
  /**
   * Stops every attach under way, and every later one until `resume`, and resolves once each has
   * settled and taken back anything it stored.
   */
  readonly stopAll: () => Promise<void>;
  /** Lets attaches run again after `stopAll` (a delete that did not take keeps the desk). */
  readonly resume: () => void;
  /** Takes back a portrait no guest ended up with (its guest left the list before it was ready). */
  readonly discard: (photoId: string) => Promise<void>;
  /** Resolves once every portrait the list refers to has been read from the device (or found missing). */
  readonly settled: () => Promise<void>;
}

/** Strict guard: only local browser blob URLs may be exposed to <img src>. */
export function isLocalPortraitUrl(url: string): boolean {
  return url.startsWith("blob:");
}

function makeBlobUrl(record: GuestPhotoRecord): string | null {
  if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return null;
  try {
    const copy = new Uint8Array(record.bytes.byteLength);
    copy.set(record.bytes);
    const url = URL.createObjectURL(new Blob([copy], { type: record.contentType }));
    return isLocalPortraitUrl(url) ? url : null;
  } catch {
    return null;
  }
}

function revokeBlobUrl(url: string): void {
  if (typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") return;
  try {
    URL.revokeObjectURL(url);
  } catch {
    // Nothing further to release.
  }
}

export function useGuestPhotos(planId: string, photoIds: readonly string[], store?: GuestPhotoStore): GuestPhotosHandle {
  const resolvedStore = useMemo(() => store ?? guestPhotoStore(), [store]);
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(() => new Map());
  /** In-memory copies of the portraits' bytes, so a portrait the browser did not keep still shows this visit. */
  const recordsRef = useRef<Map<string, GuestPhotoRecord>>(new Map());
  const urlsRef = useRef<Map<string, string>>(new Map());
  /** Portraits this browser would not keep: their bytes stay in memory until the desk goes, so Undo can bring them back. */
  const visitOnlyRef = useRef<Set<string>>(new Set());
  /** The ids the list named last time, to tell which have just left it. */
  const namedRef = useRef<ReadonlySet<string>>(new Set());
  /** The latest read of referenced portraits, for `settled`. */
  const loadingRef = useRef<Promise<void>>(Promise.resolve());
  /** Aborted by `stopAll`, renewed by `resume`: every attach reads it. */
  const stopRef = useRef<AbortController>(new AbortController());
  /** True once the desk has gone: every attach reads it too, whichever controller it began under. */
  const goneRef = useRef(false);
  /** Attaches under way, for `stopAll` to wait on. */
  const attachingRef = useRef<Set<Promise<PhotoSaveOutcome>>>(new Set());
  const idsKey = useMemo(() => [...new Set(photoIds)].sort().join(","), [photoIds]);

  useEffect(() => {
    goneRef.current = false;
    return () => { goneRef.current = true; };
  }, []);

  // Revoke every object URL when unmounting or switching plans.
  useEffect(() => {
    const currentUrls = urlsRef.current;
    const currentRecords = recordsRef.current;
    const currentVisitOnly = visitOnlyRef.current;
    return () => {
      for (const url of currentUrls.values()) revokeBlobUrl(url);
      currentUrls.clear();
      currentRecords.clear();
      currentVisitOnly.clear();
      namedRef.current = new Set();
    };
  }, [planId]);

  // Load any newly referenced photoIds, and let go of those no longer on the list.
  useEffect(() => {
    const wanted = new Set(idsKey === "" ? [] : idsKey.split(","));
    let changed = false;

    for (const id of namedRef.current) {
      if (wanted.has(id)) continue;
      const url = urlsRef.current.get(id);
      if (url !== undefined) {
        revokeBlobUrl(url);
        urlsRef.current.delete(id);
        changed = true;
      }
      // A portrait the browser did not keep has no copy but this one: it stays for Undo until the desk goes.
      if (!visitOnlyRef.current.has(id)) recordsRef.current.delete(id);
      // The list no longer names it: a tidy-up's grace starts now, so Undo in any tab can bring it back.
      // Not once the desk has stopped: a delete under way takes the portrait and its mark together.
      if (!stopRef.current.signal.aborted && !goneRef.current) void resolvedStore.release(planId, id);
    }
    namedRef.current = wanted;
    if (changed) setUrls(new Map(urlsRef.current));

    const missing = [...wanted].filter((id) => !urlsRef.current.has(id));
    if (missing.length === 0) return;

    const controller = new AbortController();
    const gone = (): boolean => controller.signal.aborted;
    loadingRef.current = (async () => {
      let loadedAny = false;
      for (const id of missing) {
        if (gone()) return;
        const record = recordsRef.current.get(id) ?? (await resolvedStore.get(planId, id));
        if (gone() || record === null) continue;
        recordsRef.current.set(id, record);
        if (!urlsRef.current.has(id)) {
          const url = makeBlobUrl(record);
          if (url !== null) {
            urlsRef.current.set(id, url);
            loadedAny = true;
          }
        }
      }
      if (!gone() && loadedAny) setUrls(new Map(urlsRef.current));
    })();

    return () => { controller.abort(); };
  }, [planId, idsKey, resolvedStore]);

  const attach = useCallback((input: Blob, adjust?: CropAdjust): Promise<PhotoSaveOutcome> => {
    const signal = stopRef.current.signal;
    const stopped = (): boolean => signal.aborted || goneRef.current;
    // Where this tab's list stood as the attach began: the portrait is stored only while that still holds.
    const view = resolvedStore.viewOf(planId);
    const work = (async (): Promise<PhotoSaveOutcome> => {
      if (stopped()) return STOPPED;
      const normalized = await normalizeGuestPhoto(input, adjust);
      if (stopped()) return STOPPED;
      if (!normalized.ok) return normalized;
      const photoId = crypto.randomUUID();
      const record: GuestPhotoRecord = {
        bytes: normalized.photo.bytes,
        contentType: normalized.photo.contentType,
      };
      const stored = await resolvedStore.putForList(planId, photoId, record, view);
      // The list this attach began for was erased, here or in another tab: nothing was written.
      if (stored === "erased") return STOPPED;
      const kept = stored === "kept";
      if (stopped()) {
        // Stopped while it was being stored: what was stored is taken back.
        await resolvedStore.remove(planId, photoId);
        return STOPPED;
      }
      recordsRef.current.set(photoId, record);
      if (!kept) visitOnlyRef.current.add(photoId);
      const url = makeBlobUrl(record);
      if (url !== null) {
        urlsRef.current.set(photoId, url);
        setUrls(new Map(urlsRef.current));
      }
      return { ok: true, photoId, kept };
    })();
    attachingRef.current.add(work);
    const settle = (): void => { attachingRef.current.delete(work); };
    void work.then(settle, settle);
    return work;
  }, [planId, resolvedStore]);

  const stopAll = useCallback(async (): Promise<void> => {
    stopRef.current.abort();
    await Promise.allSettled([...attachingRef.current]);
  }, []);

  const resume = useCallback((): void => {
    if (stopRef.current.signal.aborted) stopRef.current = new AbortController();
  }, []);

  const discard = useCallback(async (photoId: string): Promise<void> => {
    const url = urlsRef.current.get(photoId);
    if (url !== undefined) {
      revokeBlobUrl(url);
      urlsRef.current.delete(photoId);
      setUrls(new Map(urlsRef.current));
    }
    recordsRef.current.delete(photoId);
    visitOnlyRef.current.delete(photoId);
    await resolvedStore.remove(planId, photoId);
  }, [planId, resolvedStore]);

  const settled = useCallback(async (): Promise<void> => {
    // A new read can start while one is awaited (the list changed): wait until none is newer.
    let pending: Promise<void>;
    do {
      pending = loadingRef.current;
      await pending;
    } while (pending !== loadingRef.current);
  }, []);

  return { urls, attach, stopAll, resume, discard, settled };
}
