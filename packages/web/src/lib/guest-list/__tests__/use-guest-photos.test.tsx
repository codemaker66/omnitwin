import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryBackend, withBackend, type CacheBackend } from "../../idb-cache.js";
import type { NormalizePhotoResult } from "../photo-normalize.js";
import { createGuestPhotoStore, type GuestPhotoStore } from "../store.js";
import { useGuestPhotos, type PhotoSaveOutcome } from "../use-guest-photos.js";

// ---------------------------------------------------------------------------
// The desk's portrait hook and the device store under it: an attach stores
// nothing after its list is erased, in this tab or another; an attach the desk
// outlives is taken back; an id that leaves the list is marked released; and a
// portrait the browser could not keep comes back on Undo. The picture's
// preparation is stubbed; the stores are real, over one memory backend.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => ({
  normalize: vi.fn<(input: Blob) => Promise<NormalizePhotoResult>>(),
}));
vi.mock("../photo-normalize.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../photo-normalize.js")>(),
  normalizeGuestPhoto: mocks.normalize,
}));

const PLAN = "3f2b8c1e-9d4a-4b6f-8a1c-2e7d5f0a9b34";
const PREPARED: NormalizePhotoResult = {
  ok: true,
  photo: { bytes: new Uint8Array([1, 2, 3]), contentType: "image/webp", width: 256, height: 256 },
};
const STOPPED: PhotoSaveOutcome = { ok: false, reason: "stopped" };

function picture(): Blob {
  return new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: "image/jpeg" });
}

/** A picture whose preparation finishes only when the test says. */
function preparedLater(): (result: NormalizePhotoResult) => void {
  let finish: (result: NormalizePhotoResult) => void = () => undefined;
  mocks.normalize.mockImplementationOnce(() => new Promise<NormalizePhotoResult>((resolve) => { finish = resolve; }));
  return (result) => { finish(result); };
}

/** A backend whose guarded writes wait at the door until let through, as a slow device's would. */
function heldWrites(inner: CacheBackend): { readonly backend: CacheBackend; readonly letThrough: () => void; readonly waiting: () => boolean } {
  let open = (): void => undefined;
  const gate = new Promise<void>((resolve) => { open = resolve; });
  let arrived = false;
  return {
    backend: {
      get: (key) => inner.get(key),
      put: (key, value) => inner.put(key, value),
      delete: (key) => inner.delete(key),
      deleteIf: (key, matches) => inner.deleteIf(key, matches),
      upsert: (key, compute) => inner.upsert(key, compute),
      list: () => inner.list(),
      deletePrefix: (prefix, mark) => inner.deletePrefix?.(prefix, mark) ?? Promise.resolve(),
      putUnless: async (key, value, guardKey, refuse) => {
        arrived = true;
        await gate;
        return inner.putUnless?.(key, value, guardKey, refuse) ?? false;
      },
    },
    letThrough: () => { open(); },
    waiting: () => arrived,
  };
}

async function planRows(backend: CacheBackend): Promise<readonly string[]> {
  return (await backend.list()).map((row) => row.key).filter((key) => key.startsWith(`${PLAN}:`));
}

beforeEach(() => {
  mocks.normalize.mockReset();
  mocks.normalize.mockResolvedValue(PREPARED);
});

afterEach(cleanup);

describe("useGuestPhotos and the device store", () => {
  it("stores nothing for a portrait whose attach began before another tab erased the list", async () => {
    const shared = memoryBackend();
    const storeA = createGuestPhotoStore(withBackend<unknown>(shared));
    const storeB = createGuestPhotoStore(withBackend<unknown>(shared));
    const tabA = renderHook(() => useGuestPhotos(PLAN, [], storeA));
    const tabB = renderHook(() => useGuestPhotos(PLAN, [], storeB));

    // Tab B begins an attach; its picture is still being made when tab A's Delete runs.
    const finish = preparedLater();
    const attaching = tabB.result.current.attach(picture());
    await act(async () => {
      await tabA.result.current.stopAll();
      expect(await storeA.erasePlan(PLAN)).toBe(true);
      tabA.result.current.resume();
    });

    let outcome: PhotoSaveOutcome | undefined;
    await act(async () => {
      finish(PREPARED);
      outcome = await attaching;
    });
    expect(outcome).toEqual(STOPPED);
    expect(await planRows(shared)).toEqual([]);
    expect(tabB.result.current.urls.size).toBe(0);
  });

  it("stores nothing when another tab's erase lands while this tab's write is held at the store's door", async () => {
    const shared = memoryBackend();
    const slow = heldWrites(shared);
    const storeA = createGuestPhotoStore(withBackend<unknown>(shared));
    const storeB = createGuestPhotoStore(withBackend<unknown>(slow.backend));
    const tabB = renderHook(() => useGuestPhotos(PLAN, [], storeB));

    const attaching = tabB.result.current.attach(picture());
    await waitFor(() => { expect(slow.waiting()).toBe(true); });
    expect(await storeA.erasePlan(PLAN)).toBe(true);

    let outcome: PhotoSaveOutcome | undefined;
    await act(async () => {
      slow.letThrough();
      outcome = await attaching;
    });
    expect(outcome).toEqual(STOPPED);
    expect(await planRows(shared)).toEqual([]);
  });

  it("takes back a portrait whose write lands after the desk has gone", async () => {
    const shared = memoryBackend();
    const slow = heldWrites(shared);
    const store = createGuestPhotoStore(withBackend<unknown>(slow.backend));
    const desk = renderHook(() => useGuestPhotos(PLAN, [], store));

    const attaching = desk.result.current.attach(picture());
    await waitFor(() => { expect(slow.waiting()).toBe(true); });
    desk.unmount();
    slow.letThrough();

    expect(await attaching).toEqual(STOPPED);
    expect(await planRows(shared)).toEqual([]);
  });

  it("stores nothing for a picture still being made when the desk goes", async () => {
    const shared = memoryBackend();
    const store = createGuestPhotoStore(withBackend<unknown>(shared));
    const putSince = vi.spyOn(store, "putSince");
    const desk = renderHook(() => useGuestPhotos(PLAN, [], store));

    const finish = preparedLater();
    const attaching = desk.result.current.attach(picture());
    desk.unmount();
    finish(PREPARED);

    expect(await attaching).toEqual(STOPPED);
    expect(putSince).not.toHaveBeenCalled();
    expect(await planRows(shared)).toEqual([]);
  });

  it("marks a portrait released when its id leaves the list, so a tidy-up keeps it for Undo", async () => {
    const shared = memoryBackend();
    const store = createGuestPhotoStore(withBackend<unknown>(shared));
    const photoId = "00000000-0000-4000-8000-000000000501";
    expect(await store.put(PLAN, photoId, { bytes: new Uint8Array([1, 2, 3]), contentType: "image/webp" })).toBe(true);
    const desk = renderHook(({ ids }: { readonly ids: readonly string[] }) => useGuestPhotos(PLAN, ids, store), { initialProps: { ids: [photoId] } });
    await waitFor(() => { expect(desk.result.current.urls.has(photoId)).toBe(true); });

    desk.rerender({ ids: [] });
    await waitFor(async () => { expect(await planRows(shared)).toContain(`${PLAN}:${photoId}#released`); });
    expect(await planRows(shared)).toContain(`${PLAN}:${photoId}`);
  });

  it("brings back on Undo a portrait this browser could not keep, from the visit's own copy", async () => {
    const forgetful: GuestPhotoStore = {
      put: () => Promise.resolve(false),
      putSince: () => Promise.resolve("not-kept"),
      get: () => Promise.resolve(null),
      remove: () => Promise.resolve(),
      release: () => Promise.resolve(),
      erasePlan: () => Promise.resolve(true),
      prunePlan: () => Promise.resolve(),
      sweepOrphans: () => Promise.resolve(),
    };
    const desk = renderHook(({ ids }: { readonly ids: readonly string[] }) => useGuestPhotos(PLAN, ids, forgetful), { initialProps: { ids: [] as readonly string[] } });

    let outcome: PhotoSaveOutcome | undefined;
    await act(async () => { outcome = await desk.result.current.attach(picture()); });
    expect(outcome?.ok).toBe(true);
    const photoId = outcome?.ok === true ? outcome.photoId : "";
    expect(outcome?.ok === true && outcome.kept).toBe(false);

    // On the guest, then removed (the id leaves the list), then Undo (it comes back).
    desk.rerender({ ids: [photoId] });
    desk.rerender({ ids: [] });
    await waitFor(() => { expect(desk.result.current.urls.has(photoId)).toBe(false); });
    desk.rerender({ ids: [photoId] });
    await waitFor(() => { expect(desk.result.current.urls.has(photoId)).toBe(true); });
  });
});
