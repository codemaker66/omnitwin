import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTION_LOG_MAX_BATCH, ACTION_LOG_MAX_REQUEST_BYTES, ACTION_MAX_BYTES, type Action } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { flushActionLog, resetActionLogSyncForTests, type ActionLogLimits, type ActionLogPost } from "../action-log-sync.js";
import { useActionLogStore } from "../action-log-store.js";

// ---------------------------------------------------------------------------
// A layout opened again has a log of its own, and the sender may still be
// sending the earlier one. What the new log sends waits for that, in each of
// the places it can wait; and what becomes of the layout left behind changes
// nothing for the open one.
// ---------------------------------------------------------------------------

const LIMITS: ActionLogLimits = { actionBytes: ACTION_MAX_BYTES, requestBytes: ACTION_LOG_MAX_REQUEST_BYTES, batchActions: ACTION_LOG_MAX_BATCH };
const LAYOUT = "00000000-0000-4000-8000-00000000a001";
const OTHER_LAYOUT = "00000000-0000-4000-8000-00000000a002";
const MADE_AT = new Date(Date.UTC(2026, 11, 10)).toISOString();

function idOf(n: number): string { return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`; }
function ids(...numbers: readonly number[]): readonly string[] { return numbers.map(idOf); }
function entry(n: number, payload: Action["payload"] = { n }): Action {
  return { id: idOf(n), actor: { kind: "operator" }, intent: "object.place", payload, inverse: { n }, provenance: { surface: "planner" }, ts: MADE_AT };
}
function large(n: number): Action { return entry(n, { pieces: "a".repeat(300_000) }); }
function append(...actions: readonly Action[]): void { for (const action of actions) useActionLogStore.getState().append(action); }
function open(configId: string, actions: readonly Action[] = []): void { useActionLogStore.getState().beginLog(configId); append(...actions); }
function save(post: ActionLogPost, revision = 1): void { void flushActionLog({ revision, post }); }
async function tick(ms = 0): Promise<void> { await vi.advanceTimersByTimeAsync(ms); }
function answered(status: number): ApiError { return new ApiError(status, "No", "NOPE", undefined, { error: "No", code: "NOPE" }); }

interface StandIn {
  readonly post: ActionLogPost;
  readonly sent: () => readonly (readonly string[])[];
  readonly stored: (configId?: string) => readonly string[];
  readonly succeed: (index: number) => Promise<void>;
  readonly fail: (index: number, status?: number) => Promise<void>;
}

/** Keeps each id once, in the order requests land; every request waits for the test. */
function standIn(): StandIn {
  const requests: { readonly configId: string; readonly carried: readonly string[]; readonly resolve: () => void; readonly reject: (error: Error) => void }[] = [];
  const kept = new Map<string, readonly string[]>();
  return {
    post: (configId, batch) => new Promise((resolve, reject) => {
      const carried = batch.actions.map((action) => action.id);
      requests.push({ configId, carried, resolve: () => { resolve({ accepted: carried.length, duplicates: 0, limits: LIMITS }); }, reject });
    }),
    sent: () => requests.map((request) => request.carried),
    stored: (configId = LAYOUT) => kept.get(configId) ?? [],
    succeed: async (index) => {
      const request = requests[index];
      if (request === undefined) return;
      const list = kept.get(request.configId) ?? [];
      kept.set(request.configId, [...list, ...request.carried.filter((id) => !list.includes(id))]);
      request.resolve();
      await tick();
    },
    fail: async (index, status = 0) => { requests[index]?.reject(answered(status)); await tick(); },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  resetActionLogSyncForTests();
  useActionLogStore.getState().reset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => { resetActionLogSyncForTests(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe("a layout opened again while its earlier log is still being sent", () => {
  it("holds a save back while the attempt in the air still carries the earlier log's changes", async () => {
    const server = standIn();
    open(LAYOUT, [large(1)]);
    save(server.post);
    append(entry(2));
    save(server.post, 2);
    open(OTHER_LAYOUT);
    open(LAYOUT, [entry(3)]);
    save(server.post, 3);
    await server.succeed(0);
    expect(server.sent()).toEqual([ids(1), ids(2, 3)]);
    append(entry(4));
    save(server.post, 4);
    // Going now and landing first, 3 and 4 would be stored before 2.
    for (let index = server.sent().length - 1; index >= 1; index -= 1) await server.succeed(index);
    await server.succeed(2);
    await tick(600_000);
    expect(server.stored()).toEqual(ids(1, 2, 3, 4));
  });

  it("holds an absorbed save's attempt back until a small request of the earlier log is over", async () => {
    const server = standIn();
    open(LAYOUT, [large(1), entry(2)]);
    save(server.post);
    await server.succeed(0);
    append(entry(3));
    save(server.post, 2);
    expect(server.sent()).toEqual([ids(1), ids(2), ids(2, 3)]);
    open(OTHER_LAYOUT);
    open(LAYOUT, [entry(4)]);
    save(server.post, 3);
    await server.succeed(1);
    // The larger upload is over; the small request from the earlier log is not.
    for (let index = server.sent().length - 1; index >= 2; index -= 1) await server.succeed(index);
    await server.succeed(3);
    await tick(600_000);
    expect(server.stored()).toEqual(ids(1, 2, 3, 4));
  });

  it("holds its first small save back while the earlier log's larger upload is in the air", async () => {
    const server = standIn();
    open(LAYOUT, [large(1), entry(2)]);
    save(server.post);
    open(OTHER_LAYOUT);
    open(LAYOUT, [entry(3)]);
    save(server.post, 2);
    for (let index = server.sent().length - 1; index >= 0; index -= 1) await server.succeed(index);
    for (const index of [1, 2, 3]) await server.succeed(index);
    await tick(600_000);
    expect(server.stored()).toEqual(ids(1, 2, 3));
  });

  it("holds its first save back until every request of the earlier log is over, not only the first to end", async () => {
    const server = standIn();
    open(LAYOUT, [entry(1)]);
    save(server.post);
    append(entry(2));
    save(server.post, 2);
    open(OTHER_LAYOUT);
    open(LAYOUT, [entry(3)]);
    save(server.post, 3);
    expect(server.sent()).toEqual([ids(1), ids(1, 2)]);
    await server.succeed(0);
    // The earlier log's second request is still in the air: going now and
    // landing first, 3 would be stored before 2.
    for (let index = server.sent().length - 1; index >= 1; index -= 1) await server.succeed(index);
    for (let index = 2; index < server.sent().length; index += 1) await server.succeed(index);
    await tick(600_000);
    expect(server.stored()).toEqual(ids(1, 2, 3));
  });

  it("holds its first save back for an earlier request still in the air when the last one has failed", async () => {
    const server = standIn();
    open(LAYOUT, [entry(1)]);
    save(server.post);
    append(entry(2));
    save(server.post, 2);
    open(OTHER_LAYOUT);
    open(LAYOUT, [entry(3)]);
    save(server.post, 3);
    expect(server.sent()).toEqual([ids(1), ids(1, 2)]);
    await server.fail(1);
    // The earlier log's first request is still in the air: going now and
    // landing first, 3 would be stored before 1. (2 went with the layout.)
    for (let index = server.sent().length - 1; index >= 2; index -= 1) await server.succeed(index);
    await server.succeed(0);
    for (let index = 2; index < server.sent().length; index += 1) await server.succeed(index);
    await tick(600_000);
    expect(server.stored()).toEqual(ids(1, 3));
  });

  it("holds an absorbed save's attempt that carries both logs back until the earlier log's small request is over", async () => {
    const server = standIn();
    open(LAYOUT, [large(1), entry(2)]);
    save(server.post);
    append(entry(3));
    save(server.post, 2);
    await server.succeed(0);
    append(entry(4));
    save(server.post, 3);
    open(OTHER_LAYOUT);
    open(LAYOUT, [entry(5)]);
    save(server.post, 4);
    // The second save was absorbed with 1 to 3, the third went at once with 2
    // to 4, and the fourth, in the new log, was absorbed with 5. Once 2 is
    // recorded, the attempt carries 3 and 5: entries of two logs.
    await server.succeed(1);
    expect(server.sent()).toEqual([ids(1), ids(2), ids(2, 3, 4)]);
    // Going now and landing first, 5 would be stored before 4.
    for (let index = server.sent().length - 1; index > 2; index -= 1) await server.succeed(index);
    await server.succeed(2);
    for (let index = 3; index < server.sent().length; index += 1) await server.succeed(index);
    await tick(600_000);
    expect(server.stored()).toEqual(ids(1, 2, 3, 4, 5));
  });
});

describe("what becomes of the layout left behind", () => {
  it.each([
    { label: "an answer", settle: (server: StandIn) => server.succeed(0) },
    { label: "a failure time can cure", settle: (server: StandIn) => server.fail(0, 503) },
    { label: "a refusal only a save can follow", settle: (server: StandIn) => server.fail(0, 404) },
  ])("leaves the open layout's waiting try alone: $label", async ({ settle }) => {
    const server = standIn();
    open(LAYOUT, [entry(1)]);
    save(server.post);
    open(OTHER_LAYOUT, [entry(10)]);
    save(server.post, 2);
    await server.fail(1);
    await settle(server);
    await tick(5_000);
    expect(server.sent().slice(2)).toEqual([ids(10)]);
  });
});
