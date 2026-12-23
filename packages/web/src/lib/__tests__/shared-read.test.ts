import { describe, expect, it, vi } from "vitest";
import { createSharedRead } from "../shared-read.js";

/** A load whose promise the test settles by hand. */
function deferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason: unknown) => void;
} {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe("createSharedRead", () => {
  it("joins a read still in flight", async () => {
    const shared = createSharedRead<string>(30_000, () => 0);
    const pending = deferred<string>();
    const load = vi.fn(() => pending.promise);
    const first = shared.read("a", load);
    const second = shared.read("a", load);
    pending.resolve("venues");
    await expect(first).resolves.toBe("venues");
    await expect(second).resolves.toBe("venues");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("joins a read in flight however long it has taken", async () => {
    let now = 0;
    const shared = createSharedRead<string>(30_000, () => now);
    const pending = deferred<string>();
    const load = vi.fn(() => pending.promise);
    const first = shared.read("a", load);
    now = 90_000;
    const second = shared.read("a", load);
    pending.resolve("rooms");
    await expect(second).resolves.toBe("rooms");
    await expect(first).resolves.toBe("rooms");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("gives a settled read again for maxAgeMs after it arrived, then loads afresh", async () => {
    let now = 1_000;
    const shared = createSharedRead<string>(30_000, () => now);
    const load = vi.fn(() => Promise.resolve(`read at ${String(now)}`));
    await shared.read("a", load);
    now = 31_000;
    await expect(shared.read("a", load)).resolves.toBe("read at 1000");
    expect(load).toHaveBeenCalledTimes(1);
    now = 31_001;
    await expect(shared.read("a", load)).resolves.toBe("read at 31001");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("never gives a failure again", async () => {
    const shared = createSharedRead<string>(30_000, () => 0);
    const load = vi.fn<() => Promise<string>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce("venues");
    await expect(shared.read("a", load)).rejects.toThrow("offline");
    await expect(shared.read("a", load)).resolves.toBe("venues");
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("gives the failure to every reader that joined the failing read", async () => {
    const shared = createSharedRead<string>(30_000, () => 0);
    const pending = deferred<string>();
    const unused = vi.fn(() => Promise.resolve("unused"));
    const first = shared.read("a", () => pending.promise);
    const second = shared.read("a", unused);
    pending.reject(new Error("offline"));
    await expect(first).rejects.toThrow("offline");
    await expect(second).rejects.toThrow("offline");
    expect(unused).not.toHaveBeenCalled();
  });

  it("treats a load that throws as a failure and holds nothing", async () => {
    const shared = createSharedRead<string>(30_000, () => 0);
    await expect(shared.read("a", () => { throw new Error("no network"); })).rejects.toThrow("no network");
    await expect(shared.read("a", () => Promise.resolve("venues"))).resolves.toBe("venues");
  });

  it("loads afresh after clear(), even while the cleared read is in flight", async () => {
    const shared = createSharedRead<string>(30_000, () => 0);
    const pending = deferred<string>();
    const stale = shared.read("a", () => pending.promise);
    shared.clear();
    const fresh = shared.read("a", () => Promise.resolve("after the edit"));
    pending.resolve("before the edit");
    await expect(stale).resolves.toBe("before the edit");
    await expect(fresh).resolves.toBe("after the edit");
    // The cleared read arriving late never replaces the fresh one.
    await expect(shared.read("a", () => Promise.resolve("third"))).resolves.toBe("after the edit");
  });

  it("leaves the fresh read alone when a cleared read fails late", async () => {
    const shared = createSharedRead<string>(30_000, () => 0);
    const pending = deferred<string>();
    const stale = shared.read("a", () => pending.promise);
    shared.clear();
    await shared.read("a", () => Promise.resolve("fresh"));
    pending.reject(new Error("late failure"));
    await expect(stale).rejects.toThrow("late failure");
    const load = vi.fn(() => Promise.resolve("again"));
    await expect(shared.read("a", load)).resolves.toBe("fresh");
    expect(load).not.toHaveBeenCalled();
  });

  it("keeps keys apart", async () => {
    const shared = createSharedRead<string>(30_000, () => 0);
    await shared.read("venue-1", () => Promise.resolve("one"));
    await expect(shared.read("venue-2", () => Promise.resolve("two"))).resolves.toBe("two");
    await expect(shared.read("venue-1", () => Promise.resolve("other"))).resolves.toBe("one");
  });
});
