import { afterEach, describe, it, expect, vi } from "vitest";
import {
  ackProgress,
  enqueueProgress,
  inRowOrder,
  rowInTurn,
  isReplayStatusTerminal,
  isSameQueuedTick,
  listPendingProgress,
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

  it("keeps with a clearing of a row that is open on the shared sheet which of its author's own waiting checks it takes back", async () => {
    const [elaine, graham] = [{ authorUserId: "elaine" }, { authorUserId: "graham" }];
    const press = (checked: boolean, second: number, author = elaine, openThere = true): Promise<QueuedProgressOp> =>
      enqueueProgress(CONFIG, ROW, checked, null, author, { tappedAt: `2026-10-10T19:00:0${String(second)}.000Z` }, openThere);
    await press(true, 0);
    expect((await press(false, 1)).undoes).toEqual(["2026-10-10T19:00:00.000Z"]);
    // Checked and put back once more: either of the two can have reached the server.
    await press(true, 2);
    expect((await press(false, 3)).undoes).toEqual(["2026-10-10T19:00:00.000Z", "2026-10-10T19:00:02.000Z"]);
    // One of a row that is checked there is not that, and neither is one over a colleague's.
    await press(true, 4);
    expect(await press(false, 5, elaine, false)).not.toHaveProperty("undoes");
    await press(true, 6, graham);
    expect(await press(false, 7)).not.toHaveProperty("undoes");
  });
});

function op(rowKey: string, desiredChecked: boolean): QueuedProgressOp {
  return {
    configId: "cfg-1",
    rowKey,
    desiredChecked,
    queuedAt: "2026-04-18T10:00:00.000Z",
  };
}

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
    const one = inRowOrder("cfg-turns", "r1", async () => { seen.push("first starts"); await first.opened; seen.push("first ends"); });
    const two = inRowOrder("cfg-turns", "r1", () => { seen.push("second"); return Promise.resolve(); });
    await Promise.resolve();
    await Promise.resolve();
    expect(seen).toEqual(["first starts"]);
    first.open();
    await Promise.all([one, two]);
    expect(seen).toEqual(["first starts", "first ends", "second"]);
  });

  it("does not make another row, or the same row of another layout, wait", async () => {
    const held = gate();
    const seen: string[] = [];
    const blocked = inRowOrder("cfg-turns", "r1", async () => { await held.opened; seen.push("r1"); });
    expect([rowInTurn("cfg-turns", "r1"), rowInTurn("cfg-turns", "r2"), rowInTurn("another", "r1")]).toEqual([true, false, false]);
    await inRowOrder("cfg-turns", "r2", () => { seen.push("r2"); return Promise.resolve(); });
    await inRowOrder("another", "r1", () => { seen.push("r1 of another layout"); return Promise.resolve(); });
    expect(seen).toEqual(["r2", "r1 of another layout"]);
    held.open();
    await blocked;
    expect(seen).toEqual(["r2", "r1 of another layout", "r1"]);
  });

  it("gives the turn's result back, and a turn that fails does not hold up the next", async () => {
    const failed = inRowOrder("cfg-turns", "r1", () => Promise.reject(new Error("no signal")));
    const next = inRowOrder("cfg-turns", "r1", () => Promise.resolve("sent"));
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

  // This case acked a 403 before: a tablet goes round, and the answer can be
  // about somebody who signed in while the tick was on its way. A live tap
  // refused 403 is still terminal, and taken back at once.
  it("keeps a replay the server refuses for the person signed in now (403)", () => {
    expect(resolveReplayDisposition({ ok: false, status: 403 })).toBe("keep");
    expect(isReplayStatusTerminal(403)).toBe(true);
  });

  it("keeps a replay the server answers 401 queued, until the person who made it is signed in again", () => {
    expect(resolveReplayDisposition({ ok: false, status: 401 })).toBe("keep");
  });

  it("keeps a retriable failure (5xx / 408 / 429) queued", () => {
    expect(resolveReplayDisposition({ ok: false, status: 500 })).toBe("keep");
    expect(resolveReplayDisposition({ ok: false, status: 408 })).toBe("keep");
    expect(resolveReplayDisposition({ ok: false, status: 429 })).toBe("keep");
  });
});
