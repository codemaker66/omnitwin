import { describe, it, expect } from "vitest";
import { isStale, memoryBackend, withBackend, type CacheBackend } from "../idb-cache.js";

// ---------------------------------------------------------------------------
// idb-cache — tests against the in-memory backend
//
// IndexedDB semantics are wrapped; the pure-logic parts are the typed
// handle + TTL helper. We use `memoryBackend()` to stay dependency-free.
// ---------------------------------------------------------------------------

describe("withBackend", () => {
  it("round-trips a put → get", async () => {
    const handle = withBackend<{ n: number }>(memoryBackend());
    await handle.put("k", { n: 1 });
    const got = await handle.get("k");
    expect(got?.value).toEqual({ n: 1 });
  });

  it("decorates the value with an ISO-8601 storedAt timestamp", async () => {
    const handle = withBackend<string>(memoryBackend());
    await handle.put("k", "hi");
    const got = await handle.get("k");
    expect(got?.storedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/);
  });

  it("returns null for a missing key", async () => {
    const handle = withBackend<string>(memoryBackend());
    expect(await handle.get("missing")).toBeNull();
  });

  it("delete removes a key", async () => {
    const handle = withBackend<string>(memoryBackend());
    await handle.put("k", "v");
    await handle.delete("k");
    expect(await handle.get("k")).toBeNull();
  });

  it("list returns every stored entry", async () => {
    const handle = withBackend<number>(memoryBackend());
    await handle.put("a", 1);
    await handle.put("b", 2);
    await handle.put("c", 3);
    const all = await handle.list();
    expect(all).toHaveLength(3);
    expect(all.map((r) => r.key).sort()).toEqual(["a", "b", "c"]);
  });

  it("list filters out malformed rows (no storedAt)", async () => {
    const backend = memoryBackend();
    await backend.put("bad", { value: "no storedAt" });
    await backend.put("good", { storedAt: new Date().toISOString(), value: "ok" });
    const handle = withBackend<string>(backend);
    const all = await handle.list();
    expect(all.map((r) => r.key)).toEqual(["good"]);
  });

  it("get rejects values with a missing storedAt (returns null)", async () => {
    const backend = memoryBackend();
    await backend.put("k", { value: "orphan" }); // no storedAt
    const handle = withBackend<string>(backend);
    expect(await handle.get("k")).toBeNull();
  });

  // #418 round four: a row computed from the one it replaces, read and
  // written as one step of the store (one readwrite transaction on IndexedDB).
  it("upsert writes the value computed from what the key holds, or from nothing", async () => {
    const handle = withBackend<readonly string[]>(memoryBackend());
    await handle.upsert("k", (current) => [...(current?.value ?? []), "first"]);
    await handle.upsert("k", (current) => [...(current?.value ?? []), "second"]);
    expect((await handle.get("k"))?.value).toEqual(["first", "second"]);
  });

  it("upsert hands the compute nothing for a malformed row (no storedAt)", async () => {
    const backend = memoryBackend();
    await backend.put("k", { value: "orphan" });
    const handle = withBackend<string>(backend);
    await handle.upsert("k", (current) => (current === null ? "fresh" : "kept"));
    expect((await handle.get("k"))?.value).toBe("fresh");
  });
});

describe("deletePrefix", () => {
  it("deletes every key that starts with the prefix and leaves the rest", async () => {
    const backend = memoryBackend();
    const handle = withBackend<number>(backend);
    await handle.put("plan-a:1", 1);
    await handle.put("plan-a:2", 2);
    await handle.put("plan-ab:3", 3);
    await handle.put("plan-b:4", 4);
    await handle.deletePrefix("plan-a:");
    expect((await handle.list()).map((row) => row.key).sort()).toEqual(["plan-ab:3", "plan-b:4"]);
  });

  it("falls back to one delete per key on a backend without it, and rejects when the store refuses", async () => {
    const inner = memoryBackend();
    const keyByKey: CacheBackend = {
      get: (key) => inner.get(key),
      put: (key, value) => inner.put(key, value),
      delete: (key) => inner.delete(key),
      deleteIf: (key, matches) => inner.deleteIf(key, matches),
      upsert: (key, compute) => inner.upsert(key, compute),
      list: () => inner.list(),
    };
    const handle = withBackend<number>(keyByKey);
    await handle.put("p:1", 1);
    await handle.put("q:2", 2);
    await handle.deletePrefix("p:");
    expect((await handle.list()).map((row) => row.key)).toEqual(["q:2"]);
    const refusing = withBackend<number>({ ...keyByKey, list: () => Promise.reject(new Error("refused")) });
    await expect(refusing.deletePrefix("q:")).rejects.toThrow("refused");
  });
});

describe("isStale", () => {
  const now = new Date("2026-04-18T12:00:00.000Z");

  it("returns false when storedAt is within the TTL", () => {
    const stored = { storedAt: "2026-04-18T11:59:50.000Z", value: "x" };
    expect(isStale(stored, 30_000, now)).toBe(false);
  });

  it("returns true when storedAt is past the TTL", () => {
    const stored = { storedAt: "2026-04-18T11:59:00.000Z", value: "x" };
    expect(isStale(stored, 30_000, now)).toBe(true);
  });

  it("returns true for an unparseable storedAt", () => {
    const stored = { storedAt: "never", value: "x" };
    expect(isStale(stored, 30_000, now)).toBe(true);
  });

  it("returns false at exactly the TTL boundary (inclusive)", () => {
    const stored = { storedAt: "2026-04-18T11:59:30.000Z", value: "x" };
    expect(isStale(stored, 30_000, now)).toBe(false);
  });
});
