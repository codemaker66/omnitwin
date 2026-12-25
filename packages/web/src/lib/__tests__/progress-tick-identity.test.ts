import { afterEach, describe, expect, it, vi } from "vitest";
import { ackProgressIf, enqueueProgress, isStillQueued, listPendingProgress } from "../progress-sync-queue.js";
import { newOperationId } from "../operation-id.js";
import { emptyDeviceStores } from "../../test/device-store.js";

// ---------------------------------------------------------------------------
// A queued tick is known by its own id, never by the device's clock.
//
// Two taps on one row can share a millisecond and a desired state (a quick
// double tap, two tabs, a clock put back to the very time of an earlier tap).
// Clearing the earlier one once the server has it must never clear the later.
// ---------------------------------------------------------------------------

vi.mock("../idb-cache.js", async (importOriginal) =>
  (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));

const CONFIG = "00000000-0000-4000-8000-00000000000a";
const EVENT = "00000000-0000-4000-8000-0000000000e1";
const ROW_KEY = "furniture|Centre|Round table|0";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await emptyDeviceStores();
});

describe("a queued tick is known by its own id", () => {
  it("keeps a later tap made in the same millisecond, with the same state, when the earlier one is cleared", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-06-12T10:00:00.000Z"));
    const earlier = await enqueueProgress(CONFIG, ROW_KEY, true, null, { authorUserId: "first-hallkeeper" });
    // Another tab, the same instant on the device's clock, the same state, another person.
    const later = await enqueueProgress(CONFIG, ROW_KEY, true, null, { authorUserId: "second-hallkeeper" });
    expect(later.queuedAt).toBe(earlier.queuedAt);

    expect(await ackProgressIf(earlier)).toBe(false);
    expect(await listPendingProgress()).toEqual([
      expect.objectContaining({ rowKey: ROW_KEY, desiredChecked: true, authorUserId: "second-hallkeeper" }),
    ]);
    expect(await ackProgressIf(later)).toBe(true);
    expect(await listPendingProgress()).toEqual([]);
  });

  it("gives every tap an id of its own, also on a page that has no randomUUID", async () => {
    const tap = await enqueueProgress(CONFIG, ROW_KEY, true, null);
    expect(tap.opId).toMatch(UUID);

    const device = globalThis.crypto;
    vi.stubGlobal("crypto", { getRandomValues: (bytes: Uint8Array) => device.getRandomValues(bytes) });
    const ids = new Set([newOperationId(), newOperationId(), newOperationId()]);
    vi.unstubAllGlobals();
    expect(ids.size).toBe(3);
    for (const id of ids) expect(id).toMatch(UUID);
  });
});

// A sync asks this before it sends each check it listed: only the check that
// still waits for its row, at its own address, may go.
describe("knows whether a check is still the one waiting for its row", () => {
  it("not once a later one with the same state has replaced it, and the later one is", async () => {
    const earlier = await enqueueProgress(CONFIG, ROW_KEY, true, null);
    expect(await isStillQueued(earlier)).toBe(true);
    const later = await enqueueProgress(CONFIG, ROW_KEY, true, null);

    expect(await isStillQueued(earlier)).toBe(false);
    expect(await isStillQueued(later)).toBe(true);
  });

  it("does not take one made at an event's address for one on the same row with no event, nor the other way round", async () => {
    const atEvent = await enqueueProgress(CONFIG, ROW_KEY, true, EVENT);
    expect(await isStillQueued(atEvent)).toBe(true);
    expect(await isStillQueued({ ...atEvent, eventId: null })).toBe(false);

    const withNoEvent = await enqueueProgress(CONFIG, ROW_KEY, true, null);
    await ackProgressIf(atEvent);
    expect(await isStillQueued(withNoEvent)).toBe(true);
    expect(await isStillQueued(atEvent)).toBe(false);
    expect(await isStillQueued({ ...withNoEvent, eventId: EVENT })).toBe(false);
  });

  it("finds one kept before checks carried an event, under the key it was stored by", async () => {
    const { configId, rowKey, desiredChecked, queuedAt, opId } = await enqueueProgress(CONFIG, ROW_KEY, true, null);
    expect(await isStillQueued({ configId, rowKey, desiredChecked, queuedAt, ...(opId === undefined ? {} : { opId }) })).toBe(true);
  });

  it("not once it is cleared", async () => {
    const tick = await enqueueProgress(CONFIG, ROW_KEY, true, EVENT);
    await ackProgressIf(tick);
    expect(await isStillQueued(tick)).toBe(false);
  });
});
