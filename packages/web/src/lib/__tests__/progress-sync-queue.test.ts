import { afterEach, describe, it, expect, vi } from "vitest";
import {
  ackProgress,
  enqueueProgress,
  inRowOrder,
  isReplayStatusTerminal,
  isSameQueuedTick,
  listPendingProgress,
  opsStillNeedingReplay,
  partitionReplay,
  progressQueueKey,
  resolveReplayDisposition,
  type QueuedProgressOp,
} from "../progress-sync-queue.js";

// The queue keeps a tick only where the device does; happy-dom has no
// IndexedDB, so it is given a stand-in device that keeps what it is given.
vi.mock("../idb-cache.js", async (importOriginal) =>
  (await import("../../test/device-store.js")).withDeviceStores(await importOriginal()));

// Ticks belong to an event. A tick queued offline keeps its event, and a
// tick queued before ticks carried one (no event, the old key) still clears.
describe("queued ticks keep their event", () => {
  const CONFIG = "cfg-queue-keys";
  const ROW = "furniture|Centre|Round table|0";
  const EVENT = "00000000-0000-4000-8000-0000000000e1";

  afterEach(async () => {
    for (const queued of await listPendingProgress()) await ackProgress(queued.configId, queued.rowKey, queued.eventId ?? null);
  });

  it("keys a tick with no event exactly as ops were keyed before events, and one with an event apart", () => {
    expect(progressQueueKey(CONFIG, ROW, null)).toBe(`${CONFIG}:${ROW}`);
    expect(progressQueueKey(CONFIG, ROW, undefined)).toBe(`${CONFIG}:${ROW}`);
    expect(progressQueueKey(CONFIG, ROW, EVENT)).toBe(`${CONFIG}:${EVENT}:${ROW}`);
  });

  it("clears a tick queued with no event with a plain ack", async () => {
    await enqueueProgress(CONFIG, ROW, true);
    expect(await listPendingProgress()).toEqual([expect.objectContaining({ configId: CONFIG, rowKey: ROW, eventId: null, desiredChecked: true })]);
    await ackProgress(CONFIG, ROW);
    expect(await listPendingProgress()).toEqual([]);
  });

  it("keeps an event's tick apart from the eventless one for the same row, and clears it only with its event", async () => {
    await enqueueProgress(CONFIG, ROW, true, EVENT);
    await enqueueProgress(CONFIG, ROW, false);
    expect((await listPendingProgress()).map((queued) => [queued.eventId, queued.desiredChecked]))
      .toEqual(expect.arrayContaining([[EVENT, true], [null, false]]));

    await ackProgress(CONFIG, ROW);
    expect((await listPendingProgress()).map((queued) => queued.eventId)).toEqual([EVENT]);
    await ackProgress(CONFIG, ROW, EVENT);
    expect(await listPendingProgress()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// progress-sync-queue — pure replay-decision logic
//
// After the tablet comes back online, the queue is drained by
// re-issuing each PATCH. But if another device already toggled the
// same row while we were offline, the server may already reflect
// our desired state. `opsStillNeedingReplay` filters the queue to
// just the ops that would CHANGE server state.
// ---------------------------------------------------------------------------

function op(rowKey: string, desiredChecked: boolean): QueuedProgressOp {
  return {
    configId: "cfg-1",
    rowKey,
    desiredChecked,
    queuedAt: "2026-04-18T10:00:00.000Z",
  };
}

describe("opsStillNeedingReplay", () => {
  it("returns empty when no ops are queued", () => {
    expect(opsStillNeedingReplay([], new Set())).toEqual([]);
  });

  it("keeps ops whose desired state differs from server state", () => {
    const queued = [op("r1", true), op("r2", false)];
    // Server has r1 unchecked (needs check) and r2 unchecked (already matches).
    const result = opsStillNeedingReplay(queued, new Set<string>());
    expect(result.map((o) => o.rowKey)).toEqual(["r1"]);
  });

  it("drops ops already matching server state", () => {
    const queued = [op("r1", true), op("r2", true)];
    const serverChecked = new Set(["r1", "r2"]);
    const result = opsStillNeedingReplay(queued, serverChecked);
    expect(result).toEqual([]);
  });

  it("keeps uncheck ops when server still shows checked", () => {
    const queued = [op("r1", false)];
    const serverChecked = new Set(["r1"]);
    const result = opsStillNeedingReplay(queued, serverChecked);
    expect(result.map((o) => o.rowKey)).toEqual(["r1"]);
  });

  it("handles a mix correctly", () => {
    const queued = [
      op("a", true),  // server unchecked → needs replay
      op("b", false), // server unchecked → no-op
      op("c", true),  // server checked   → no-op
      op("d", false), // server checked   → needs replay
    ];
    const serverChecked = new Set(["c", "d"]);
    const result = opsStillNeedingReplay(queued, serverChecked);
    expect(result.map((o) => o.rowKey).sort()).toEqual(["a", "d"]);
  });

  it("preserves input order (stable filter)", () => {
    const queued = [op("z", true), op("y", true), op("x", true)];
    const result = opsStillNeedingReplay(queued, new Set<string>());
    expect(result.map((o) => o.rowKey)).toEqual(["z", "y", "x"]);
  });
});

describe("partitionReplay", () => {
  it("splits queued ops into replay (server differs) and converged (server matches)", () => {
    const queued = [
      op("a", true),  // server unchecked → replay
      op("b", false), // server unchecked → converged
      op("c", true),  // server checked   → converged
      op("d", false), // server checked   → replay
    ];
    const { replay, converged } = partitionReplay(queued, new Set(["c", "d"]));
    expect(replay.map((o) => o.rowKey)).toEqual(["a", "d"]);
    expect(converged.map((o) => o.rowKey)).toEqual(["b", "c"]);
  });

  it("is a true partition — every queued op lands in exactly one bucket", () => {
    const queued = [op("a", true), op("b", false), op("c", true)];
    const serverChecked = new Set(["b"]);
    const { replay, converged } = partitionReplay(queued, serverChecked);
    expect(replay.length + converged.length).toBe(queued.length);
    const allKeys = [...replay, ...converged].map((o) => o.rowKey).sort();
    expect(allKeys).toEqual(["a", "b", "c"]);
  });

  it("returns everything as converged when the server already matches all intents", () => {
    const queued = [op("a", true), op("b", true)];
    const { replay, converged } = partitionReplay(queued, new Set(["a", "b"]));
    expect(replay).toEqual([]);
    expect(converged.map((o) => o.rowKey)).toEqual(["a", "b"]);
  });

  it("handles an empty queue", () => {
    const { replay, converged } = partitionReplay([], new Set(["x"]));
    expect(replay).toEqual([]);
    expect(converged).toEqual([]);
  });
});

// The server keeps the last write it hears for a row, so a row's writes take
// turns and a replay checks its tick is still the one queued.
describe("a row's writes take turns", () => {
  const EVENT = "00000000-0000-4000-8000-0000000000e1";

  function gate(): { readonly opened: Promise<void>; readonly open: () => void } {
    let open: () => void = () => undefined;
    const opened = new Promise<void>((resolve) => { open = resolve; });
    return { opened, open };
  }

  it("runs turns for one row in the order asked, each after the one before has settled", async () => {
    const first = gate();
    const seen: string[] = [];
    const one = inRowOrder("cfg-turns", "r1", null, async () => { seen.push("first starts"); await first.opened; seen.push("first ends"); });
    const two = inRowOrder("cfg-turns", "r1", null, () => { seen.push("second"); return Promise.resolve(); });
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toEqual(["first starts"]);
    first.open();
    await Promise.all([one, two]);
    expect(seen).toEqual(["first starts", "first ends", "second"]);
  });

  it("does not make another row, or the same row of another event's sheet, wait", async () => {
    const held = gate();
    const seen: string[] = [];
    const blocked = inRowOrder("cfg-turns", "r1", null, async () => { await held.opened; seen.push("r1"); });
    await inRowOrder("cfg-turns", "r2", null, () => { seen.push("r2"); return Promise.resolve(); });
    await inRowOrder("cfg-turns", "r1", EVENT, () => { seen.push("r1 of the event"); return Promise.resolve(); });
    expect(seen).toEqual(["r2", "r1 of the event"]);
    held.open();
    await blocked;
    expect(seen).toEqual(["r2", "r1 of the event", "r1"]);
  });

  it("gives the turn's result back, and a turn that fails does not hold up the next", async () => {
    const failed = inRowOrder("cfg-turns", "r1", null, () => Promise.reject(new Error("no signal")));
    const next = inRowOrder("cfg-turns", "r1", null, () => Promise.resolve("sent"));
    await expect(failed).rejects.toThrow("no signal");
    await expect(next).resolves.toBe("sent");
  });

  it("knows a queued tick from the newer one that replaced it", () => {
    const queued = op("r1", true);
    expect(isSameQueuedTick({ ...queued }, queued)).toBe(true);
    expect(isSameQueuedTick({ ...queued, desiredChecked: false }, queued)).toBe(false);
    expect(isSameQueuedTick({ ...queued, queuedAt: "2026-04-18T10:00:05.000Z" }, queued)).toBe(false);
    expect(isSameQueuedTick({ ...queued, rowKey: "r2" }, queued)).toBe(false);
    expect(isSameQueuedTick({ ...queued, eventId: EVENT }, queued)).toBe(false);
    // No event recorded and "no event" are the one queue entry.
    expect(isSameQueuedTick({ ...queued, eventId: null }, queued)).toBe(true);
  });
});

describe("isReplayStatusTerminal", () => {
  it("treats 4xx (except 401/408/429) as terminal — the op can never succeed", () => {
    for (const status of [400, 403, 404, 409, 410, 422]) {
      expect(isReplayStatusTerminal(status)).toBe(true);
    }
  });

  it("treats 401 as retriable: the session has ended, the tick has not been refused", () => {
    // The API answers an expired or missing token 401. The same tick lands
    // once someone is signed in again, under whoever signs in next.
    expect(isReplayStatusTerminal(401)).toBe(false);
  });

  it("treats 408 (timeout) and 429 (rate limited) as retriable", () => {
    expect(isReplayStatusTerminal(408)).toBe(false);
    expect(isReplayStatusTerminal(429)).toBe(false);
  });

  it("treats 5xx as retriable — the server may recover", () => {
    for (const status of [500, 502, 503, 504]) {
      expect(isReplayStatusTerminal(status)).toBe(false);
    }
  });

  it("treats non-error statuses as non-terminal", () => {
    for (const status of [200, 201, 204, 304, 399]) {
      expect(isReplayStatusTerminal(status)).toBe(false);
    }
  });
});

describe("resolveReplayDisposition", () => {
  it("acks a successful replay", () => {
    expect(resolveReplayDisposition({ ok: true, status: 200 })).toBe("ack");
  });

  it("keeps a network failure (no status) for the next flush", () => {
    expect(resolveReplayDisposition({ ok: false, status: null })).toBe("keep");
  });

  it("drops (acks) a terminal 4xx so it can't poison the queue forever", () => {
    expect(resolveReplayDisposition({ ok: false, status: 404 })).toBe("ack");
    expect(resolveReplayDisposition({ ok: false, status: 400 })).toBe("ack");
  });

  // This case acked a 403 before: a tablet goes round, and someone who may
  // read the sheet but not tick it signing in deleted the last hallkeeper's
  // ticks. A live tap refused 403 is still terminal, and taken back at once.
  it("keeps a replay the server refuses for the person signed in now (403), for someone who may send it", () => {
    expect(resolveReplayDisposition({ ok: false, status: 403 })).toBe("keep");
    expect(isReplayStatusTerminal(403)).toBe(true);
  });

  it("keeps a replay the server answers 401 queued, for whoever signs in next", () => {
    expect(resolveReplayDisposition({ ok: false, status: 401 })).toBe("keep");
  });

  it("keeps a retriable failure (5xx / 408 / 429) queued", () => {
    expect(resolveReplayDisposition({ ok: false, status: 500 })).toBe("keep");
    expect(resolveReplayDisposition({ ok: false, status: 408 })).toBe("keep");
    expect(resolveReplayDisposition({ ok: false, status: 429 })).toBe("keep");
  });
});
