import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  RuntimeProfileVerifiedByteCache,
  type RuntimeProfileVerifiedByteIdentity,
} from "../lib/runtime-profile-verified-byte-cache.js";

function identity(bytes: Buffer): RuntimeProfileVerifiedByteIdentity {
  return {
    sha256: createHash("sha256").update(bytes).digest("hex"),
    sizeBytes: bytes.byteLength,
  };
}

function cache(options: Partial<ConstructorParameters<typeof RuntimeProfileVerifiedByteCache>[0]> = {}) {
  return new RuntimeProfileVerifiedByteCache({
    maximumBytes: 64,
    maximumEntries: 4,
    ttlMilliseconds: 1_000,
    ...options,
  });
}

function abortReason(signal: AbortSignal): Error {
  return signal.reason instanceof Error
    ? signal.reason
    : new DOMException("upstream aborted", "AbortError");
}

/** Lets every pending promise reaction, and Node's unhandled-rejection check, run. */
function settle(): Promise<void> {
  return new Promise((resolve) => {
    setImmediate(resolve);
  });
}

describe("RuntimeProfileVerifiedByteCache", () => {
  it("coalesces concurrent loads and reuses only SHA-verified bytes", async () => {
    const bytes = Buffer.from("reviewed-runtime-profile-member", "utf8");
    let finish: ((value: Buffer) => void) | undefined;
    const loader = vi.fn(() => new Promise<Buffer>((resolve) => {
      finish = resolve;
    }));
    const store = cache();

    const first = store.load(identity(bytes), undefined, loader);
    const second = store.load(identity(bytes), undefined, loader);
    await Promise.resolve();
    expect(loader).toHaveBeenCalledTimes(1);
    finish?.(bytes);

    await expect(first).resolves.toEqual(bytes);
    await expect(second).resolves.toEqual(bytes);
    await expect(store.load(identity(bytes), undefined, loader)).resolves.toEqual(bytes);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(store.snapshot()).toEqual({
      cachedEntries: 1,
      cachedBytes: bytes.byteLength,
      activeFlights: 0,
    });
  });

  it("never caches bytes whose size or SHA-256 differs from the immutable identity", async () => {
    const expected = Buffer.from("expected", "utf8");
    const changed = Buffer.from("changed!", "utf8");
    const loader = vi.fn().mockResolvedValue(changed);
    const store = cache();

    await expect(store.load(identity(expected), undefined, loader)).rejects.toThrow(
      "did not match their immutable identity",
    );
    await expect(store.load(identity(expected), undefined, loader)).rejects.toThrow();
    expect(loader).toHaveBeenCalledTimes(2);
    expect(store.snapshot().cachedEntries).toBe(0);
  });

  it("aborts a shared upstream load only after every waiting consumer leaves", async () => {
    const bytes = Buffer.from("shared", "utf8");
    let upstreamSignal: AbortSignal | undefined;
    const loader = vi.fn((signal: AbortSignal) => new Promise<Buffer>((_resolve, reject) => {
      upstreamSignal = signal;
      signal.addEventListener("abort", () => {
        reject(signal.reason instanceof Error
          ? signal.reason
          : new DOMException("upstream aborted", "AbortError"));
      }, { once: true });
    }));
    const firstController = new AbortController();
    const secondController = new AbortController();
    const store = cache();

    const first = store.load(identity(bytes), firstController.signal, loader);
    const second = store.load(identity(bytes), secondController.signal, loader);
    await Promise.resolve();
    firstController.abort(new DOMException("first left", "AbortError"));
    await expect(first).rejects.toThrow("first left");
    expect(upstreamSignal?.aborted).toBe(false);

    secondController.abort(new DOMException("second left", "AbortError"));
    await expect(second).rejects.toThrow("second left");
    expect(upstreamSignal?.aborted).toBe(true);
    await Promise.resolve();
    expect(store.snapshot().activeFlights).toBe(0);
  });

  it("starts nothing for a request that was cancelled before it asked", async () => {
    const bytes = Buffer.from("never-asked-for", "utf8");
    const loader = vi.fn((signal: AbortSignal) => Promise.reject<Buffer>(abortReason(signal)));
    const onUnhandledRejection = vi.fn();
    const controller = new AbortController();
    controller.abort(new DOMException("left before asking", "AbortError"));
    const store = cache();

    process.on("unhandledRejection", onUnhandledRejection);
    try {
      await expect(store.load(identity(bytes), controller.signal, loader)).rejects.toThrow(
        "left before asking",
      );
      await settle();
      expect(loader).not.toHaveBeenCalled();
      expect(onUnhandledRejection).not.toHaveBeenCalled();
      expect(store.snapshot()).toEqual({ cachedEntries: 0, cachedBytes: 0, activeFlights: 0 });
    } finally {
      process.off("unhandledRejection", onUnhandledRejection);
    }
  });

  it("refuses a request that was cancelled before it asked, even when the bytes are at hand", async () => {
    const bytes = Buffer.from("already-here", "utf8");
    const loader = vi.fn().mockResolvedValue(bytes);
    const controller = new AbortController();
    const store = cache();
    await store.load(identity(bytes), undefined, loader);
    controller.abort(new DOMException("left before asking", "AbortError"));

    await expect(store.load(identity(bytes), controller.signal, loader)).rejects.toThrow(
      "left before asking",
    );
    await expect(store.load(identity(bytes), undefined, loader)).resolves.toEqual(bytes);
    expect(loader).toHaveBeenCalledTimes(1);
  });

  it("lets a third person join a download that one of two has left", async () => {
    const bytes = Buffer.from("still-wanted", "utf8");
    let finish: ((value: Buffer) => void) | undefined;
    const loader = vi.fn(() => new Promise<Buffer>((resolve) => {
      finish = resolve;
    }));
    const thirdLoader = vi.fn().mockResolvedValue(bytes);
    const firstController = new AbortController();
    const store = cache();

    const first = store.load(identity(bytes), firstController.signal, loader);
    const second = store.load(identity(bytes), undefined, loader);
    await Promise.resolve();
    firstController.abort(new DOMException("first left", "AbortError"));
    const third = store.load(identity(bytes), undefined, thirdLoader);
    await expect(first).rejects.toThrow("first left");
    expect(store.snapshot().activeFlights).toBe(1);

    finish?.(bytes);
    await expect(second).resolves.toEqual(bytes);
    await expect(third).resolves.toEqual(bytes);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(thirdLoader).not.toHaveBeenCalled();
  });

  it("does not hand a cancelled download to the next person", async () => {
    const bytes = Buffer.from("asked-for-again", "utf8");
    const firstLoader = vi.fn((signal: AbortSignal) => new Promise<Buffer>((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        reject(abortReason(signal));
      }, { once: true });
    }));
    const secondLoader = vi.fn().mockResolvedValue(bytes);
    const thirdLoader = vi.fn().mockResolvedValue(bytes);
    const firstController = new AbortController();
    const store = cache();

    const first = store.load(identity(bytes), firstController.signal, firstLoader);
    await Promise.resolve();
    expect(firstLoader).toHaveBeenCalledTimes(1);

    // The second person asks in the very step in which the first one leaves.
    firstController.abort(new DOMException("first left", "AbortError"));
    const second = store.load(identity(bytes), new AbortController().signal, secondLoader);
    await Promise.all([
      expect(first).rejects.toThrow("first left"),
      expect(second).resolves.toEqual(bytes),
    ]);
    expect(firstLoader).toHaveBeenCalledTimes(1);
    expect(secondLoader).toHaveBeenCalledTimes(1);

    await settle();
    await expect(store.load(identity(bytes), undefined, thirdLoader)).resolves.toEqual(bytes);
    expect(thirdLoader).not.toHaveBeenCalled();
    expect(store.snapshot()).toEqual({
      cachedEntries: 1,
      cachedBytes: bytes.byteLength,
      activeFlights: 0,
    });
  });

  it("an old download that ends late does not take the new one with it", async () => {
    const bytes = Buffer.from("still-downloading", "utf8");
    let failFirst: ((error: Error) => void) | undefined;
    let finishSecond: ((value: Buffer) => void) | undefined;
    // This loader never looks at its signal, so cancelling does not end it.
    const firstLoader = vi.fn(() => new Promise<Buffer>((_resolve, reject) => {
      failFirst = reject;
    }));
    const secondLoader = vi.fn(() => new Promise<Buffer>((resolve) => {
      finishSecond = resolve;
    }));
    const thirdLoader = vi.fn().mockResolvedValue(bytes);
    const firstController = new AbortController();
    const store = cache();

    const first = store.load(identity(bytes), firstController.signal, firstLoader);
    await Promise.resolve();
    expect(firstLoader).toHaveBeenCalledTimes(1);
    firstController.abort(new DOMException("first left", "AbortError"));
    const second = store.load(identity(bytes), new AbortController().signal, secondLoader);
    await expect(first).rejects.toThrow("first left");
    expect(secondLoader).toHaveBeenCalledTimes(1);

    failFirst?.(new Error("storage connection reset"));
    await settle();
    expect(store.snapshot().activeFlights).toBe(1);

    const third = store.load(identity(bytes), undefined, thirdLoader);
    finishSecond?.(bytes);
    await expect(second).resolves.toEqual(bytes);
    await expect(third).resolves.toEqual(bytes);
    expect(secondLoader).toHaveBeenCalledTimes(1);
    expect(thirdLoader).not.toHaveBeenCalled();
    expect(store.snapshot().activeFlights).toBe(0);
  });

  it("expires entries and evicts least-recently-used bytes within both bounds", async () => {
    let now = 100;
    const store = cache({
      maximumBytes: 7,
      maximumEntries: 2,
      ttlMilliseconds: 10,
      now: () => now,
    });
    const firstBytes = Buffer.from("four", "utf8");
    const secondBytes = Buffer.from("five", "utf8");
    const firstLoader = vi.fn().mockResolvedValue(firstBytes);
    const secondLoader = vi.fn().mockResolvedValue(secondBytes);

    await store.load(identity(firstBytes), undefined, firstLoader);
    await store.load(identity(secondBytes), undefined, secondLoader);
    expect(store.snapshot()).toEqual({ cachedEntries: 1, cachedBytes: 4, activeFlights: 0 });
    await store.load(identity(firstBytes), undefined, firstLoader);
    expect(firstLoader).toHaveBeenCalledTimes(2);

    now += 11;
    await store.load(identity(firstBytes), undefined, firstLoader);
    expect(firstLoader).toHaveBeenCalledTimes(3);
  });
});
