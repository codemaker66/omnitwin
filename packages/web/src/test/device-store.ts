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
// A case can also take the device's storage away (`setDeviceKeepsWork(false)`),
// make its next writes fail to commit (`failDeviceWrites(true)`), or leave them
// without an answer (`silenceDevice`) until the device answers at last
// (`answerFromDevice`).
// ---------------------------------------------------------------------------

type CacheModule = typeof import("../lib/idb-cache.js");

/** What the device leaves without an answer: nothing; its writes, which then
 *  neither commit nor fail; or everything, as a database that never opens. */
export type DeviceSilence = "nothing" | "writes" | "everything";

const stores = new Map<string, CacheBackend>();
const device: { keepsWork: boolean; writesFail: boolean; silence: DeviceSilence } = { keepsWork: true, writesFail: false, silence: "nothing" };
/** Stores ("database/store") whose writes fail while the others' commit. */
const failingStores = new Set<string>();

/** A write that did not commit, as an aborted IndexedDB transaction rejects. */
function refused(): Promise<never> {
  return Promise.reject(new Error("The write did not commit."));
}

/** What was asked of the device while it was silent, in the order it was asked. */
const unanswered: { readonly answer: () => Promise<void>; readonly fail: () => void }[] = [];

/** Whether the device is working through what it was asked while it was silent. */
let answering = false;

/** Asks the device now, or leaves the question unanswered while it is silent. */
function ask<T>(kind: "read" | "write", run: () => Promise<T>): Promise<T> {
  if (!answering && (device.silence === "nothing" || (device.silence === "writes" && kind === "read"))) return run();
  return new Promise<T>((resolve, reject) => {
    unanswered.push({
      answer: () => run().then(resolve, reject),
      fail: () => { reject(new Error("The device never answered.")); },
    });
  });
}

function storeFor(actual: CacheModule, name: string): CacheBackend {
  const kept = stores.get(name);
  if (kept !== undefined) return kept;
  const memory = actual.memoryBackend();
  const fails = (): boolean => device.writesFail || failingStores.has(name);
  const backend: CacheBackend = {
    get: (key) => ask("read", () => memory.get(key)),
    put: (key, value) => ask("write", () => (fails() ? refused() : memory.put(key, value))),
    delete: (key) => ask("write", () => (fails() ? refused() : memory.delete(key))),
    deleteIf: (key, matches) => ask("write", () => (fails() ? refused() : memory.deleteIf(key, matches))),
    upsert: (key, compute) => ask("write", () => (fails() ? refused() : memory.upsert(key, compute))),
    list: () => ask("read", () => memory.list()),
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

/** What the stand-in device leaves without an answer from now on. What it was
 *  asked while it was silent stays unanswered when it answers again, as a
 *  request to a database that hung stays out while later ones are answered. */
export function silenceDevice(silence: DeviceSilence): void {
  device.silence = silence;
}

/** The device answers at last: what it was asked while it was silent is done
 *  now, in the order it was asked, and it answers from here on. What an answer
 *  makes the page ask goes behind what already waits, as in a database, whose
 *  transactions run in the order they were begun. */
export async function answerFromDevice(): Promise<void> {
  device.silence = "nothing";
  answering = true;
  try {
    while (unanswered.length > 0) {
      await unanswered.shift()?.answer();
      // Whatever that answer sets in motion is asked before the next is done.
      await new Promise<void>((next) => { setImmediate(next); });
    }
  } finally {
    answering = false;
  }
}

/** The device answers the first thing it was asked while it was silent, and that
 *  alone: the rest stays unanswered, and it is as silent as it was. */
export async function answerOldestFromDevice(): Promise<void> {
  await unanswered.shift()?.answer();
}

/** What a case left unanswered fails, so that nothing a page is still waiting
 *  on (a row's turn, held for the whole module) reaches the next case. */
export function failUnansweredDevice(): void {
  device.silence = "nothing";
  for (const asked of unanswered.splice(0)) asked.fail();
}

/** The rows one store holds, as written. */
export async function deviceStoreRows(name: string): Promise<readonly { readonly key: string; readonly value: unknown }[]> {
  return (await stores.get(name)?.list()) ?? [];
}

/** A new, empty device that keeps work: for the end of each case. */
export async function emptyDeviceStores(): Promise<void> {
  device.keepsWork = true;
  device.writesFail = false;
  failUnansweredDevice();
  failingStores.clear();
  for (const backend of stores.values()) {
    for (const row of await backend.list()) await backend.delete(row.key);
  }
}
