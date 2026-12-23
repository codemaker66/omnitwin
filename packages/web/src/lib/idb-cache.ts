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
//   - `handle.durable`           — whether what is put here outlasts the page.
//
// A write (put, delete and the one-step writes below) settles when its
// transaction has committed, and rejects when the transaction is aborted:
// a caller told "written" may tell a person "saved".
//   - `handle.deleteIf(key, matches)` — deletes only while the entry still
//     matches, compared and deleted in one step of the store.
//   - `handle.upsert(key, compute)`   — writes what `compute` makes of the
//     entry the key holds now, read and written in one step of the store.
//   - `handle.list()`            — iterate all keys (sync queue).
//   - `handle.deletePrefix(p, mark)` — deletes every key that starts with `p`
//     (and writes `mark`, if given), in one step of the store where the
//     backend can.
//   - `handle.putUnless(key, value, guardKey, refuse)` — writes unless
//     `refuse` holds for what `guardKey` stores, read and written in one
//     step of the store where the backend can.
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
  /** Deletes every entry whose key starts with `prefix`, then writes `mark`
   *  (if given) under its own key, as one step that reads no values (one
   *  readwrite transaction on IndexedDB): the mark is stored exactly when the
   *  entries are gone. Optional: a handle over a backend without it deletes
   *  the entries one by one, then writes the mark. */
  deletePrefix?(prefix: string, mark?: { readonly key: string; readonly value: unknown }): Promise<void>;
  /** Writes `value` under `key` unless `refuse` holds for what `guardKey`
   *  stores now (undefined for nothing), read and written as one step: no
   *  other write (another tab's included) can come between the read and the
   *  write. Resolves whether it wrote. Optional: a handle over a backend
   *  without it reads, then writes. */
  putUnless?(key: string, value: unknown, guardKey: string, refuse: (guard: unknown) => boolean): Promise<boolean>;
}

export interface CacheHandle<T> {
  /** Whether what is put here outlasts the page. False for the in-memory
   *  store a browser without IndexedDB falls back to: a caller that tells a
   *  person their work is saved on the device asks this first. */
  readonly durable: boolean;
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
  /** Deletes every entry whose key starts with `prefix`, then stores `mark`
   *  (if given): in one step of the store where the backend can, otherwise one
   *  by one. Rejects when the store refuses, so the caller knows some entries
   *  may remain. */
  deletePrefix(prefix: string, mark?: { readonly key: string; readonly value: T }): Promise<void>;
  /** Writes `value` under `key` unless `refuse` holds for the entry
   *  `guardKey` holds now (null for none), read and written as one step of
   *  the store where the backend can. Resolves whether it wrote. */
  putUnless(key: string, value: T, guardKey: string, refuse: (guard: StoredValue<T> | null) => boolean): Promise<boolean>;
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
    // Every matching key, then the mark, in one step of the event loop.
    deletePrefix(prefix, mark) {
      for (const key of [...store.keys()]) {
        if (key.startsWith(prefix)) store.delete(key);
      }
      if (mark !== undefined) store.set(mark.key, mark.value);
      return Promise.resolve();
    },
    // The guard's read and the write in one step of the event loop.
    putUnless(key, value, guardKey, refuse) {
      if (refuse(store.get(guardKey))) return Promise.resolve(false);
      store.set(key, value);
      return Promise.resolve(true);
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

  /** Begins the one transaction a connection is opened for. The connection is
   *  closed with it: `close` lets what was begun end first, and a connection
   *  left open would hold up any later upgrade of this database. */
  function begin(db: IDBDatabase, mode: IDBTransactionMode): IDBTransaction {
    try {
      return db.transaction(storeName, mode);
    } finally {
      db.close();
    }
  }

  async function tx<R>(
    mode: IDBTransactionMode,
    op: (store: IDBObjectStore) => IDBRequest<R>,
  ): Promise<R> {
    const db = await openDb();
    return new Promise<R>((resolve, reject) => {
      const transaction = begin(db, mode);
      const store = transaction.objectStore(storeName);
      const req = op(store);
      if (mode === "readonly") {
        req.onsuccess = () => {
          resolve(req.result);
        };
        req.onerror = () => {
          reject(req.error ?? new Error("indexedDB op failed"));
        };
        return;
      }
      // A write is kept only once its transaction has committed. The request
      // succeeds before that, and the commit can still fail (the store is
      // full, the disk errs, the page is closing): the transaction aborts and
      // nothing is stored. So a write settles with its transaction, as the
      // one-step writes below do, never with its request.
      transaction.oncomplete = () => {
        resolve(req.result);
      };
      transaction.onerror = () => {
        reject(transaction.error ?? req.error ?? new Error("indexedDB write failed"));
      };
      transaction.onabort = () => {
        reject(transaction.error ?? req.error ?? new Error("indexedDB write aborted"));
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
        const transaction = begin(db, "readwrite");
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
        const transaction = begin(db, "readwrite");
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
        const transaction = begin(db, "readonly");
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
    // One readwrite transaction deletes the whole key range and writes the
    // mark after it: both land or neither does, and it reads no value.
    async deletePrefix(prefix, mark) {
      const db = await openDb();
      return new Promise<void>((resolve, reject) => {
        const transaction = begin(db, "readwrite");
        const store = transaction.objectStore(storeName);
        store.delete(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
        if (mark !== undefined) store.put(mark.value, mark.key);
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
    // The guard's read and the write share one readwrite transaction, as
    // upsert's do. Readwrite transactions on one store run one at a time, in
    // every tab, so a write a guard refuses can never land after the guard was
    // written. `refuse` runs inside the read's success callback; if it throws,
    // the transaction aborts and nothing is written.
    async putUnless(key, value, guardKey, refuse) {
      const db = await openDb();
      return new Promise<boolean>((resolve, reject) => {
        const transaction = begin(db, "readwrite");
        const store = transaction.objectStore(storeName);
        let wrote = false;
        const read = store.get(guardKey) as IDBRequest<unknown>;
        read.onsuccess = () => {
          if (refuse(read.result)) return;
          store.put(value, key);
          wrote = true;
        };
        transaction.oncomplete = () => {
          resolve(wrote);
        };
        transaction.onerror = () => {
          reject(transaction.error ?? new Error("indexedDB guarded write failed"));
        };
        transaction.onabort = () => {
          reject(transaction.error ?? new Error("indexedDB guarded write aborted"));
        };
      });
    },
  };
}

/**
 * Open a typed cache. In a browser with IndexedDB, uses IDB; falls
 * back to in-memory when unavailable (SSR, Safari private mode), and the
 * handle then says it is not durable: nothing put there outlasts the page.
 */
export function openCache<T>(opts: {
  readonly dbName: string;
  readonly storeName: string;
}): CacheHandle<T> {
  return typeof indexedDB === "undefined"
    ? withBackend<T>(memoryBackend(), false)
    : withBackend<T>(idbBackend(opts.dbName, opts.storeName));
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
 * touching `openCache`. `durable` is what the handle says of itself
 * (CacheHandle.durable); a backend handed in is taken to keep what it is
 * given unless the caller says otherwise.
 */
export function withBackend<T>(backend: CacheBackend, durable = true): CacheHandle<T> {
  return {
    durable,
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
    async deletePrefix(prefix, mark) {
      const stored = mark === undefined
        ? undefined
        : { key: mark.key, value: { storedAt: new Date().toISOString(), value: mark.value } satisfies StoredValue<T> };
      if (backend.deletePrefix !== undefined) {
        await backend.deletePrefix(prefix, stored);
        return;
      }
      for (const row of await backend.list()) {
        if (row.key.startsWith(prefix)) await backend.delete(row.key);
      }
      if (stored !== undefined) await backend.put(stored.key, stored.value);
    },
    async putUnless(key, value, guardKey, refuse) {
      const stored: StoredValue<T> = { storedAt: new Date().toISOString(), value };
      const decide = (raw: unknown): boolean => refuse(asStoredValue<T>(raw));
      if (backend.putUnless !== undefined) return backend.putUnless(key, stored, guardKey, decide);
      if (decide(await backend.get(guardKey))) return false;
      await backend.put(key, stored);
      return true;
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
