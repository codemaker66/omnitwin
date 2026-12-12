/**
 * Local-only object-URL manager for guest portraits kept on this device.
 *
 * Reads normalized portrait bytes from the device photo store (or an in-memory
 * fallback when IndexedDB refuses writes), creates short-lived `blob:` URLs
 * for only the currently referenced photo ids, and revokes every URL when it
 * is no longer referenced or when the component unmounts. Nothing leaves this
 * browser.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { normalizeGuestPhoto, type CropAdjust, type PhotoRefusalReason } from "./photo-normalize.js";
import { guestPhotoStore, type GuestPhotoRecord, type GuestPhotoStore } from "./store.js";

export type PhotoSaveOutcome =
  | { readonly ok: true; readonly photoId: string; readonly kept: boolean }
  | { readonly ok: false; readonly reason: PhotoRefusalReason };

export interface GuestPhotosHandle {
  /** Local `blob:` URLs keyed by photoId. Never remote, never contains guest text. */
  readonly urls: ReadonlyMap<string, string>;
  /** Normalize an image file/blob, store it locally, and return its new photoId. */
  readonly attach: (input: Blob, adjust?: CropAdjust) => Promise<PhotoSaveOutcome>;
  /** Re-frame an already stored portrait with new crop settings (returns a new photoId so undo keeps the old one). */
  readonly reframe: (photoId: string, adjust: CropAdjust) => Promise<PhotoSaveOutcome>;
  /** Remove a portrait from the device store and revoke its local URL. */
  readonly remove: (photoId: string) => Promise<void>;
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

export function useGuestPhotos(
  planId: string,
  photoIds: readonly string[],
  store?: GuestPhotoStore,
): GuestPhotosHandle {
  const resolvedStore = useMemo(() => store ?? guestPhotoStore(), [store]);
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(() => new Map());
  /** In-memory cache of raw normalized bytes so reframing and no-storage tabs work seamlessly. */
  const recordsRef = useRef<Map<string, GuestPhotoRecord>>(new Map());
  const urlsRef = useRef<Map<string, string>>(new Map());
  /** The latest read of referenced portraits, for `settled`. */
  const loadingRef = useRef<Promise<void>>(Promise.resolve());
  /** False once the component has gone: a portrait finished after that gets no local URL to leak. */
  const mountedRef = useRef(true);
  const idsKey = useMemo(() => [...new Set(photoIds)].sort().join(","), [photoIds]);

  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  // Revoke every object URL when unmounting or switching plans.
  useEffect(() => {
    const currentUrls = urlsRef.current;
    const currentRecords = recordsRef.current;
    return () => {
      for (const url of currentUrls.values()) revokeBlobUrl(url);
      currentUrls.clear();
      currentRecords.clear();
    };
  }, [planId]);

  // Load any newly referenced photoIds and release URLs for ids no longer on the list.
  useEffect(() => {
    const wanted = new Set(idsKey === "" ? [] : idsKey.split(","));
    let changed = false;

    for (const [id, url] of urlsRef.current) {
      if (!wanted.has(id)) {
        revokeBlobUrl(url);
        urlsRef.current.delete(id);
        recordsRef.current.delete(id);
        changed = true;
      }
    }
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

  const attach = useCallback(async (input: Blob, adjust?: CropAdjust): Promise<PhotoSaveOutcome> => {
    const normalized = await normalizeGuestPhoto(input, adjust);
    if (!normalized.ok) return normalized;
    const photoId = crypto.randomUUID();
    const record: GuestPhotoRecord = {
      bytes: normalized.photo.bytes,
      contentType: normalized.photo.contentType,
    };
    const kept = await resolvedStore.put(planId, photoId, record);
    if (!mountedRef.current) return { ok: true, photoId, kept };
    recordsRef.current.set(photoId, record);
    const url = makeBlobUrl(record);
    if (url !== null) {
      urlsRef.current.set(photoId, url);
      setUrls(new Map(urlsRef.current));
    }
    return { ok: true, photoId, kept };
  }, [planId, resolvedStore]);

  const reframe = useCallback(async (photoId: string, adjust: CropAdjust): Promise<PhotoSaveOutcome> => {
    const existing = recordsRef.current.get(photoId) ?? (await resolvedStore.get(planId, photoId));
    if (existing === null) return { ok: false, reason: "decode-failed" };
    const copy = new Uint8Array(existing.bytes.byteLength);
    copy.set(existing.bytes);
    return attach(new Blob([copy], { type: existing.contentType }), adjust);
  }, [planId, resolvedStore, attach]);

  const remove = useCallback(async (photoId: string): Promise<void> => {
    const existingUrl = urlsRef.current.get(photoId);
    if (existingUrl !== undefined) {
      revokeBlobUrl(existingUrl);
      urlsRef.current.delete(photoId);
      setUrls(new Map(urlsRef.current));
    }
    recordsRef.current.delete(photoId);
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

  return { urls, attach, reframe, remove, settled };
}
