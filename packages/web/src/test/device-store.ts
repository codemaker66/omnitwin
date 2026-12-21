import type { CacheBackend, CacheHandle } from "../lib/idb-cache.js";

// ---------------------------------------------------------------------------
// device-store — a stand-in for a device that keeps what it is given
//
// happy-dom has no IndexedDB, so under test `openCache` falls back to a store
// that lives in the page's memory and says so (`durable: false`). A queue asked
// to keep work there refuses, as it must on such a device. A suite about work
// that IS kept gives the page a device that keeps it:
//
//   vi.mock("../../lib/idb-cache.js", async (importOriginal) =>
//     (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));
//
// Every module that opens the same database and store then reads and writes
// the same rows, as tabs of one browser do, until `emptyDeviceStores()`.
// A case can also take the device's storage away (`setDeviceKeepsWork(false)`)
// or make its next writes fail to commit (`failDeviceWrites(true)`).
// ---------------------------------------------------------------------------

type CacheModule = typeof import("../lib/idb-cache.js");

const stores = new Map<string, CacheBackend>();
const device = { keepsWork: true, writesFail: false };
/** Stores ("database/store") whose writes fail while the others' commit. */
const failingStores = new Set<string>();

/** A write that did not commit, as an aborted IndexedDB transaction rejects. */
function refused(): Promise<never> {
  return Promise.reject(new Error("The write did not commit."));
}

function storeFor(actual: CacheModule, name: string): CacheBackend {
  const kept = stores.get(name);
  if (kept !== undefined) return kept;
  const memory = actual.memoryBackend();
  const fails = (): boolean => device.writesFail || failingStores.has(name);
  const backend: CacheBackend = {
    get: (key) => memory.get(key),
    put: (key, value) => (fails() ? refused() : memory.put(key, value)),
    delete: (key) => (fails() ? refused() : memory.delete(key)),
    deleteIf: (key, matches) => (fails() ? refused() : memory.deleteIf(key, matches)),
    upsert: (key, compute) => (fails() ? refused() : memory.upsert(key, compute)),
    list: () => memory.list(),
  };
  stores.set(name, backend);
  return backend;
}

/** The cache module with `openCache` handing out the stand-in device's stores. */
export function withDeviceStores(actual: CacheModule): CacheModule {
  return {
    ...actual,
    openCache: <T,>(opts: { readonly dbName: string; readonly storeName: string }): CacheHandle<T> => {
      const handle = actual.withBackend<T>(storeFor(actual, `${opts.dbName}/${opts.storeName}`));
      // Asked each time: a case may take the device's storage away after a
      // module has opened its store.
      return { ...handle, get durable() { return device.keepsWork; } };
    },
  };
}

/** Whether the stand-in device has storage that outlasts the page. */
export function setDeviceKeepsWork(keeps: boolean): void {
  device.keepsWork = keeps;
}

/** Whether the stand-in device's writes fail to commit. */
export function failDeviceWrites(fail: boolean): void {
  device.writesFail = fail;
}

/** Whether one store's writes ("database/store") fail to commit, while every
 *  other store's still do. */
export function failStoreWrites(name: string, fail: boolean): void {
  if (fail) failingStores.add(name);
  else failingStores.delete(name);
}

/** The rows one store holds, as written. */
export async function deviceStoreRows(name: string): Promise<readonly { readonly key: string; readonly value: unknown }[]> {
  return (await stores.get(name)?.list()) ?? [];
}

/** A new, empty device that keeps work: for the end of each case. */
export async function emptyDeviceStores(): Promise<void> {
  device.keepsWork = true;
  device.writesFail = false;
  failingStores.clear();
  for (const backend of stores.values()) {
    for (const row of await backend.list()) await backend.delete(row.key);
  }
}
