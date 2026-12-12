// ---------------------------------------------------------------------------
// idb-cache — tiny typed key/value cache backed by IndexedDB.
//
// Built for the offline hallkeeper tablet, where we need to:
//
//   - Store the /v2 JSON payload for the current config so the sheet
//     renders instantly on next mount even when the WiFi dropped.
//   - Queue progress PATCH calls that failed because the tablet was
//     offline, then flush them on reconnect.
//
// We deliberately avoid a larger IDB wrapper (idb, dexie) to stay
// zero-dep. The surface is:
//
//   - `openCache<T>(name, store)` — returns a typed handle.
//   - `handle.put(key, value)`   — upsert.
//   - `handle.get(key)`          — returns StoredValue<T> | null.
//   - `handle.delete(key)`       — idempotent.
//   - `handle.deleteIf(key, matches)` — deletes only while the entry still
//     matches, compared and deleted in one step of the store.
//   - `handle.upsert(key, compute)`   — writes what `compute` makes of the
//     entry the key holds now, read and written in one step of the store.
//   - `handle.list()`            — iterate all keys (sync queue).
//   - `handle.deletePrefix(p)`   — deletes every key that starts with `p`,
//     in one step of the store where the backend can.
//
// `StoredValue<T>` wraps the payload with a `storedAt` ISO-8601 string
// so a TTL-aware consumer can decide whether to serve stale or fetch.
//
// STORAGE BACKEND INJECTION
// --------------------------
// Tests instantiate with an in-memory Map-backed backend; production
// uses IndexedDB. Both implement the `CacheBackend` interface. This
// keeps `idb-cache` pure-logic testable without `fake-indexeddb`.
// ---------------------------------------------------------------------------

export interface StoredValue<T> {
  readonly storedAt: string;
  readonly value: T;
}

export interface CacheBackend {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<void>;
  /** Deletes the entry only while `matches` holds for what it stores, read
   *  and deleted as one step: no other write (another tab's included) can
   *  come between the compare and the delete. Resolves whether it deleted. */
  deleteIf(key: string, matches: (value: unknown) => boolean): Promise<boolean>;
  /** Writes the entry `compute` makes from what the key stores now
   *  (undefined for nothing), read and written as one step: no other write
   *  (another tab's included) can come between the read and the write. */
  upsert(key: string, compute: (value: unknown) => unknown): Promise<void>;
  list(): Promise<{ key: string; value: unknown }[]>;
  /** Deletes every entry whose key starts with `prefix`, as one step that
   *  reads no values (one readwrite transaction on IndexedDB). Optional: a
   *  handle over a backend without it deletes the entries one by one. */
  deletePrefix?(prefix: string): Promise<void>;
}

export interface CacheHandle<T> {
  get(key: string): Promise<StoredValue<T> | null>;
  put(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  /** Deletes the entry only while it still matches, compared and deleted as
   *  one step of the store. Resolves whether it deleted. */
  deleteIf(key: string, matches: (stored: StoredValue<T>) => boolean): Promise<boolean>;
  /** Writes the value `compute` makes from the entry the key holds now (null
   *  for none), read and written as one step of the store. */
  upsert(key: string, compute: (stored: StoredValue<T> | null) => T): Promise<void>;
  list(): Promise<{ key: string; stored: StoredValue<T> }[]>;
  /** Deletes every entry whose key starts with `prefix`: in one step of the
   *  store where the backend can, otherwise one by one. Rejects when the store
   *  refuses, so the caller knows some entries may remain. */
  deletePrefix(prefix: string): Promise<void>;
}

/**
 * In-memory backend — used by tests and as a fallback when IndexedDB
 * is unavailable (SSR, Safari private mode). Backend is a plain Map;
 * no persistence across page reloads.
 */
export function memoryBackend(): CacheBackend {
  const store = new Map<string, unknown>();
  return {
    // eslint-disable-next-line @typescript-eslint/require-await
    async get(key) {
      return store.get(key) ?? null;
    },
    // eslint-disable-next-line @typescript-eslint/require-await
    async put(key, value) {
      store.set(key, value);
    },
    // eslint-disable-next-line @typescript-eslint/require-await
    async delete(key) {
      store.delete(key);
    },
    // No await between the read and the delete: one step of the event loop.
    // eslint-disable-next-line @typescript-eslint/require-await
    async deleteIf(key, matches) {
      if (!store.has(key) || !matches(store.get(key))) return false;
      store.delete(key);
      return true;
    },
    // The read and the write in one step of the event loop.
    upsert(key, compute) {
      store.set(key, compute(store.get(key)));
      return Promise.resolve();
    },
    // eslint-disable-next-line @typescript-eslint/require-await
    async list() {
      return Array.from(store.entries()).map(([key, value]) => ({ key, value }));
    },
    // Every matching key in one step of the event loop.
    deletePrefix(prefix) {
      for (const key of [...store.keys()]) {
        if (key.startsWith(prefix)) store.delete(key);
      }
      return Promise.resolve();
    },
  };
}

/**
 * IndexedDB backend — production default. Opens a single database
 * per `dbName`; each cache handle maps to an object store inside it.
 * Requests are wrapped in Promises.
 */
function idbBackend(dbName: string, storeName: string): CacheBackend {
  function openDb(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName);
        }
      };
      req.onsuccess = () => {
        resolve(req.result);
      };
      req.onerror = () => {
        reject(req.error ?? new Error("indexedDB open failed"));
      };
    });
  }

  async function tx<R>(
    mode: IDBTransactionMode,
    op: (store: IDBObjectStore) => IDBRequest<R>,
  ): Promise<R> {
    const db = await openDb();
    return new Promise<R>((resolve, reject) => {
      const transaction = db.transaction(storeName, mode);
      const store = transaction.objectStore(storeName);
      const req = op(store);
      req.onsuccess = () => {
        resolve(req.result);
      };
      req.onerror = () => {
        reject(req.error ?? new Error("indexedDB op failed"));
      };
    });
  }

  return {
    async get(key) {
      return await tx("readonly", (s) => s.get(key) as IDBRequest<unknown>);
    },
    async put(key, value) {
      await tx("readwrite", (s) => s.put(value, key));
    },
    async delete(key) {
      await tx("readwrite", (s) => s.delete(key));
    },
    // The read and the delete share one readwrite transaction on the store.
    // IndexedDB runs readwrite transactions whose scopes overlap one at a
    // time, across every connection to the database (other tabs included),
    // so no other write can land between the compare and the delete.
    // `matches` runs inside the read's success callback, while the
    // transaction is still active.
    async deleteIf(key, matches) {
      const db = await openDb();
      return new Promise<boolean>((resolve, reject) => {
        const transaction = db.transaction(storeName, "readwrite");
        const store = transaction.objectStore(storeName);
        let deleted = false;
        const read = store.get(key) as IDBRequest<unknown>;
        read.onsuccess = () => {
          if (read.result === undefined || !matches(read.result)) return;
          store.delete(key);
          deleted = true;
        };
        transaction.oncomplete = () => {
          resolve(deleted);
        };
        transaction.onerror = () => {
          reject(transaction.error ?? new Error("indexedDB conditional delete failed"));
        };
        transaction.onabort = () => {
          reject(transaction.error ?? new Error("indexedDB conditional delete aborted"));
        };
      });
    },
    // The read and the write share one readwrite transaction, as deleteIf's
    // do: no other write can land between them. `compute` runs inside the
    // read's success callback, while the transaction is still active; if it
    // throws, the transaction aborts and nothing is written.
    async upsert(key, compute) {
      const db = await openDb();
      return new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(storeName, "readwrite");
        const store = transaction.objectStore(storeName);
        const read = store.get(key) as IDBRequest<unknown>;
        read.onsuccess = () => {
          store.put(compute(read.result), key);
        };
        transaction.oncomplete = () => {
          resolve();
        };
        transaction.onerror = () => {
          reject(transaction.error ?? new Error("indexedDB update failed"));
        };
        transaction.onabort = () => {
          reject(transaction.error ?? new Error("indexedDB update aborted"));
        };
      });
    },
    async list() {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        const transaction = db.transaction(storeName, "readonly");
        const store = transaction.objectStore(storeName);
        const results: { key: string; value: unknown }[] = [];
        const req = store.openCursor();
        req.onsuccess = () => {
          const cursor = req.result;
          if (cursor === null) {
            resolve(results);
            return;
          }
          // IDBValidKey is `string | number | Date | BufferSource | Array<IDBValidKey>`.
          // Our keys are always strings (see put() above), so a runtime
          // check + cast is safe; non-string keys are filtered out.
          const k = cursor.key;
          if (typeof k === "string") {
            results.push({ key: k, value: cursor.value as unknown });
          }
          cursor.continue();
        };
        req.onerror = () => {
          reject(req.error ?? new Error("indexedDB cursor failed"));
        };
      });
    },
    // One readwrite transaction deletes the whole key range: it lands whole or
    // not at all, and it reads no value.
    async deletePrefix(prefix) {
      const db = await openDb();
      return new Promise<void>((resolve, reject) => {
        const transaction = db.transaction(storeName, "readwrite");
        transaction.objectStore(storeName).delete(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
        transaction.oncomplete = () => {
          resolve();
        };
        transaction.onerror = () => {
          reject(transaction.error ?? new Error("indexedDB range delete failed"));
        };
        transaction.onabort = () => {
          reject(transaction.error ?? new Error("indexedDB range delete aborted"));
        };
      });
    },
  };
}

/**
 * Open a typed cache. In a browser with IndexedDB, uses IDB; falls
 * back to in-memory when unavailable (SSR, Safari private mode).
 */
export function openCache<T>(opts: {
  readonly dbName: string;
  readonly storeName: string;
}): CacheHandle<T> {
  const backend: CacheBackend = typeof indexedDB === "undefined"
    ? memoryBackend()
    : idbBackend(opts.dbName, opts.storeName);

  return withBackend<T>(backend);
}

/** A stored entry, or null for anything that is not one. */
function asStoredValue<T>(raw: unknown): StoredValue<T> | null {
  if (raw === null || typeof raw !== "object") return null;
  const r = raw as { storedAt?: unknown; value?: unknown };
  if (typeof r.storedAt !== "string") return null;
  return { storedAt: r.storedAt, value: r.value as T };
}

/**
 * Construct a typed handle given a specific backend. Pure wiring —
 * exported so tests can inject `memoryBackend()` directly without
 * touching `openCache`.
 */
export function withBackend<T>(backend: CacheBackend): CacheHandle<T> {
  return {
    async get(key) {
      return asStoredValue<T>(await backend.get(key));
    },
    async put(key, value) {
      const stored: StoredValue<T> = { storedAt: new Date().toISOString(), value };
      await backend.put(key, stored);
    },
    async delete(key) {
      await backend.delete(key);
    },
    async deleteIf(key, matches) {
      return backend.deleteIf(key, (raw) => {
        const stored = asStoredValue<T>(raw);
        return stored !== null && matches(stored);
      });
    },
    async upsert(key, compute) {
      await backend.upsert(key, (raw): StoredValue<T> => ({
        storedAt: new Date().toISOString(),
        value: compute(asStoredValue<T>(raw)),
      }));
    },
    async list() {
      const rows = await backend.list();
      return rows
        .filter((row): row is { key: string; value: StoredValue<T> } => {
          const raw = row.value as { storedAt?: unknown } | null;
          return raw !== null && typeof raw === "object" && typeof raw.storedAt === "string";
        })
        .map((row) => ({ key: row.key, stored: row.value }));
    },
    async deletePrefix(prefix) {
      if (backend.deletePrefix !== undefined) {
        await backend.deletePrefix(prefix);
        return;
      }
      for (const row of await backend.list()) {
        if (row.key.startsWith(prefix)) await backend.delete(row.key);
      }
    },
  };
}

/**
 * Given a stored value and a TTL in ms, returns true when the value
 * is stale (older than TTL). Pure helper for SWR consumers.
 */
export function isStale(stored: StoredValue<unknown>, ttlMs: number, now: Date = new Date()): boolean {
  const storedAtMs = new Date(stored.storedAt).getTime();
  if (Number.isNaN(storedAtMs)) return true;
  return now.getTime() - storedAtMs > ttlMs;
}
