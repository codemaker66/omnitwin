import { openCache, type CacheHandle } from "./idb-cache.js";
import { isTheirs, type KeptWork } from "./kept-work.js";

// ---------------------------------------------------------------------------
// refused-work — queued work the server refused for good, set aside
//
// A queue replays what could not be sent. Some of it the server answers with
// a refusal that no later try can change (the layout is gone, the request is
// not one it takes). Such work used to be cleared from the queue without a
// word. It is now set aside here instead, on the device, and the page that
// owns it names each item with Copy and Discard: nothing a person did on the
// floor leaves the device without their press.
//
// The order is always: set aside here first, then clear from the queue. A
// page that dies between the two leaves the item in both, and the next
// replay sets it aside again under the same key.
//
// Each surface keeps its own database (the hallkeeper sheet's ticks, the
// event-day board's changes), apart from its queue: a page from before this
// store never reads it.
// ---------------------------------------------------------------------------

export interface RefusedWork<T> {
  /** The key it is kept under: the one it had in its queue. */
  readonly key: string;
  readonly work: T;
  /** The server's answer: its HTTP status. */
  readonly status: number;
  readonly refusedAt: string;
}

export interface RefusedWorkStore<T> {
  /** Keeps an item the server refused for good. Rejects when the device
   *  could not keep it: the caller then leaves it in its queue. */
  setAside(key: string, work: T, status: number): Promise<void>;
  /** Everything set aside, the earliest refusal first. */
  list(): Promise<readonly RefusedWork<T>[]>;
  /** Removes an item: only ever on a person's press. */
  discard(key: string): Promise<void>;
}

const STORE_NAME = "refused";

/** Where each page sets aside what the server refused for good. */
export const REFUSED_WORK_DBS = {
  eventDayBoard: "omnitwin-event-day-refused",
  dayBoard: "omnitwin-day-board-refused",
  setupSheet: "omnitwin-hallkeeper-refused",
} as const;

/** How much of one person's is set aside on this device, whichever page set
 *  it aside. The Day Board keeps the queued row itself; the other two keep it
 *  as `op`, beside what they name it by. */
export async function countRefusedOf(personId: string): Promise<number> {
  const pages = await Promise.all(Object.values(REFUSED_WORK_DBS)
    .map((dbName) => openRefusedWork<KeptWork & { readonly op?: KeptWork }>(dbName).list()));
  return pages.flat().filter(({ work }) => isTheirs(work.op ?? work, personId)).length;
}

/**
 * Opens a surface's set-aside store. In a browser without IndexedDB the
 * store lives as long as the object returned here does, which is all such a
 * device can do; a queue on that device keeps nothing to refuse.
 */
export function openRefusedWork<T>(dbName: string): RefusedWorkStore<T> {
  let handle: CacheHandle<RefusedWork<T>> | null = null;
  const store = (): CacheHandle<RefusedWork<T>> => {
    handle ??= openCache<RefusedWork<T>>({ dbName, storeName: STORE_NAME });
    return handle;
  };
  return {
    async setAside(key, work, status) {
      await store().put(key, { key, work, status, refusedAt: new Date().toISOString() });
    },
    async list() {
      const rows = await store().list();
      return rows
        .map((row) => row.stored.value)
        .sort((a, b) => a.refusedAt.localeCompare(b.refusedAt));
    },
    async discard(key) {
      await store().delete(key);
    },
  };
}
