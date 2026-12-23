import { afterEach, describe, expect, it, vi } from "vitest";
import { memoryBackend, openCache, withBackend } from "../idb-cache.js";

// ---------------------------------------------------------------------------
// idb-cache — a write is kept when its transaction commits, not before
//
// IndexedDB answers a write's request before the transaction that carries it
// has committed, and the commit can still fail: a store that is full reports
// it there. A caller told "written" tells a person "saved on this device", so
// the handle must not settle a write on the request alone.
//
// The stand-in below is IndexedDB as far as one store's transactions go: a
// request succeeds first, and its transaction then commits or aborts.
// ---------------------------------------------------------------------------

type Handler = (() => void) | null;

interface FakeRequest {
  result: unknown;
  error: DOMException | null;
  onsuccess: Handler;
  onerror: Handler;
  onupgradeneeded?: Handler;
}

function fakeIndexedDb(writes: "commit" | "abort"): {
  readonly indexedDB: { readonly open: () => FakeRequest };
  /** What has committed. */
  readonly rows: Map<string, unknown>;
  /** What happened, in order. */
  readonly events: string[];
  /** Connections opened, and how many of them have been closed. */
  readonly connections: { opened: number; closed: number };
} {
  const rows = new Map<string, unknown>();
  const events: string[] = [];
  const connections = { opened: 0, closed: 0 };
  const later = (run: () => void): void => { setTimeout(run, 0); };

  const transaction = (_storeName: string, mode: string): unknown => {
    const staged = new Map(rows);
    const tx: { oncomplete: Handler; onabort: Handler; onerror: Handler; error: DOMException | null; objectStore: () => unknown } = {
      oncomplete: null, onabort: null, onerror: null, error: null, objectStore: () => store,
    };
    const request = (result: unknown): FakeRequest => {
      const req: FakeRequest = { result, error: null, onsuccess: null, onerror: null };
      later(() => {
        events.push("request succeeded");
        req.onsuccess?.();
        later(() => {
          if (mode === "readonly" || writes === "commit") {
            rows.clear();
            for (const [key, value] of staged) rows.set(key, value);
            events.push("transaction committed");
            tx.oncomplete?.();
            return;
          }
          tx.error = new DOMException("The store is full.", "QuotaExceededError");
          events.push("transaction aborted");
          tx.onabort?.();
        });
      });
      return req;
    };
    const store = {
      get: (key: string): FakeRequest => request(rows.get(key)),
      put: (value: unknown, key: string): FakeRequest => { staged.set(key, value); return request(key); },
      delete: (key: string): FakeRequest => { staged.delete(key); return request(undefined); },
    };
    return tx;
  };

  const db = { objectStoreNames: { contains: (): boolean => true }, createObjectStore: (): void => undefined, transaction, close: (): void => { connections.closed += 1; } };
  const open = (): FakeRequest => {
    const req: FakeRequest = { result: db, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
    later(() => { connections.opened += 1; req.onsuccess?.(); });
    return req;
  };
  return { indexedDB: { open }, rows, events, connections };
}

afterEach(() => { vi.unstubAllGlobals(); });

describe("a write is kept when its transaction commits", () => {
  it("settles a put only once the transaction has committed, after the request succeeded", async () => {
    const fake = fakeIndexedDb("commit");
    vi.stubGlobal("indexedDB", fake.indexedDB);
    const handle = openCache<number>({ dbName: "kept", storeName: "rows" });

    await handle.put("k", 1).then(() => { fake.events.push("put settled"); });

    expect(fake.events).toEqual(["request succeeded", "transaction committed", "put settled"]);
    expect(fake.rows.has("k")).toBe(true);
  });

  it("rejects a put whose transaction aborts after the request succeeded, and stores nothing", async () => {
    const fake = fakeIndexedDb("abort");
    vi.stubGlobal("indexedDB", fake.indexedDB);
    const handle = openCache<number>({ dbName: "kept", storeName: "rows" });

    await expect(handle.put("k", 1)).rejects.toThrow("The store is full.");

    expect(fake.events).toEqual(["request succeeded", "transaction aborted"]);
    expect(fake.rows.has("k")).toBe(false);
  });

  it("settles a delete only once the transaction has committed", async () => {
    const fake = fakeIndexedDb("commit");
    fake.rows.set("k", { storedAt: "2026-12-19T09:00:00.000Z", value: 1 });
    vi.stubGlobal("indexedDB", fake.indexedDB);
    const handle = openCache<number>({ dbName: "kept", storeName: "rows" });

    await handle.delete("k").then(() => { fake.events.push("delete settled"); });

    expect(fake.events).toEqual(["request succeeded", "transaction committed", "delete settled"]);
    expect(fake.rows.has("k")).toBe(false);
  });

  it("rejects a delete whose transaction aborts, and the entry stays", async () => {
    const fake = fakeIndexedDb("abort");
    fake.rows.set("k", { storedAt: "2026-12-19T09:00:00.000Z", value: 1 });
    vi.stubGlobal("indexedDB", fake.indexedDB);
    const handle = openCache<number>({ dbName: "kept", storeName: "rows" });

    await expect(handle.delete("k")).rejects.toThrow("The store is full.");

    expect(fake.rows.has("k")).toBe(true);
  });

  it("still answers a read from its request", async () => {
    const fake = fakeIndexedDb("commit");
    fake.rows.set("k", { storedAt: "2026-12-19T09:00:00.000Z", value: 7 });
    vi.stubGlobal("indexedDB", fake.indexedDB);
    const handle = openCache<number>({ dbName: "kept", storeName: "rows" });

    expect((await handle.get("k"))?.value).toBe(7);
  });
});

// A connection left open would hold up any later upgrade of the database.
describe("a connection is closed with the one transaction it was opened for", () => {
  it.each(["commit", "abort"] as const)("whatever was asked, when its writes %s", async (writes) => {
    const fake = fakeIndexedDb(writes);
    vi.stubGlobal("indexedDB", fake.indexedDB);
    const handle = openCache<number>({ dbName: "kept", storeName: "rows" });

    await handle.put("k", 1).catch(() => undefined);
    await handle.get("k");
    await handle.delete("k").catch(() => undefined);

    expect(fake.connections).toEqual({ opened: 3, closed: 3 });
  });
});

describe("a store says whether what it is given outlasts the page", () => {
  it("is not durable where the browser has no IndexedDB", () => {
    expect(typeof indexedDB).toBe("undefined");
    expect(openCache<number>({ dbName: "kept", storeName: "rows" }).durable).toBe(false);
  });

  it("is durable over IndexedDB, and over a backend handed in unless told otherwise", () => {
    expect(withBackend<number>(memoryBackend()).durable).toBe(true);
    expect(withBackend<number>(memoryBackend(), false).durable).toBe(false);
    vi.stubGlobal("indexedDB", fakeIndexedDb("commit").indexedDB);
    expect(openCache<number>({ dbName: "kept", storeName: "rows" }).durable).toBe(true);
  });
});
