import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACTION_LOG_MAX_BATCH,
  ACTION_LOG_MAX_REQUEST_BYTES,
  ACTION_MAX_BYTES,
  utf8ByteLength,
  type Action,
} from "@omnitwin/types";
import { _resetTokenGetterForTests, setTokenGetter } from "../../api/auth-bridge.js";
import { ApiError } from "../../api/client.js";
import { useAuthStore, type AuthUser } from "../auth-store.js";
import {
  ACTION_LOG_AT_ONCE_BYTES,
  ACTION_LOG_RETRY_WAITS_MS,
  ACTION_LOG_SLOWEST_UPLINK_BYTES_PER_SECOND,
  ACTION_LOG_UPLOAD_TIMEOUT_MS,
  actionLogAnswerWaitMs,
  endActionLogRetries,
  flushActionLog,
  resetActionLogSyncForTests,
  type ActionLogLimits,
  type ActionLogPost,
} from "../action-log-sync.js";
import { ACTION_LOG_FOLD_COUNT, MAX_ACTION_LOG_ENTRIES, useActionLogStore } from "../action-log-store.js";

// ---------------------------------------------------------------------------
// When the change record is sent, and in what order it may land. A small tail
// goes at once while little of the layout's history is going up; any other
// goes one upload at a time, in smaller requests once one has been given up; a
// failure time can cure is tried again without a save. The
// server keeps each id once, in the order requests land, and the history is
// replayed in that order: so the cases look at what the server holds.
// What the server refuses, and what is set aside for it, is
// action-log-sync-server.test.ts.
// ---------------------------------------------------------------------------

const LIMITS: ActionLogLimits = { actionBytes: ACTION_MAX_BYTES, requestBytes: ACTION_LOG_MAX_REQUEST_BYTES, batchActions: ACTION_LOG_MAX_BATCH };
const LAYOUT = "00000000-0000-4000-8000-00000000a001";
const OTHER_LAYOUT = "00000000-0000-4000-8000-00000000a002";
const MINUTE = 60_000;

function idOf(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function ids(...numbers: readonly number[]): readonly string[] {
  return numbers.map(idOf);
}

/** The whole numbers from `from` to `to`, both included. */
function range(from: number, to: number): readonly number[] {
  return Array.from({ length: to - from + 1 }, (_, index) => from + index);
}

function entry(n: number, payload: Action["payload"] = { n }): Action {
  return {
    id: idOf(n),
    actor: { kind: "operator" },
    intent: "object.place",
    payload,
    inverse: { n },
    provenance: { surface: "planner" },
    ts: "2026-12-10T10:00:00.000Z",
  };
}

/** An entry larger than one request's usual load: it goes alone. */
function large(n: number): Action {
  return entry(n, { pieces: "a".repeat(300_000) });
}

function append(...actions: readonly Action[]): void {
  for (const action of actions) useActionLogStore.getState().append(action);
}

function open(configId: string, actions: readonly Action[] = []): void {
  useActionLogStore.getState().beginLog(configId);
  append(...actions);
}

function save(post: ActionLogPost, revision = 1): Promise<void> {
  return flushActionLog({ revision, post });
}

function cursor(): number {
  return useActionLogStore.getState().sentCount;
}

/** Lets promises settle, and `ms` pass. */
async function tick(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

function noAnswer(): ApiError {
  return new ApiError(0, "Network error", "NETWORK_ERROR");
}

function answered(status: number, limits?: ActionLogLimits, details?: unknown): ApiError {
  return new ApiError(status, "No", "NOPE", details, { error: "No", code: "NOPE", ...(limits === undefined ? {} : { limits }) });
}

interface InTheAir {
  readonly configId: string;
  readonly ids: readonly string[];
  readonly bytes: number;
  readonly signal: AbortSignal | undefined;
  /** The request reaches the server, which keeps what it lacks. */
  readonly land: () => void;
  readonly answer: () => void;
  readonly fail: (error: Error) => void;
}

interface StandIn {
  readonly post: ActionLogPost;
  readonly requests: readonly InTheAir[];
  /** The ids of each request sent, in order. */
  readonly sent: () => readonly (readonly string[])[];
  readonly stored: (configId?: string) => readonly string[];
  /** Lands and answers request `index`, then lets the sender go on. */
  readonly succeed: (index: number) => Promise<void>;
  readonly fail: (index: number, error?: Error) => Promise<void>;
}

/** A stand-in for the route and its table: each id once, in the order requests
 *  land. Every request waits for the test to land it, answer it or fail it. */
function standIn(): StandIn {
  const requests: InTheAir[] = [];
  const kept = new Map<string, readonly string[]>();
  const post: ActionLogPost = (configId, batch, signal) => new Promise((resolve, reject) => {
    const carried = batch.actions.map((action) => action.id);
    requests.push({
      configId,
      ids: carried,
      signal,
      bytes: utf8ByteLength(JSON.stringify(batch)),
      land: () => {
        const list = kept.get(configId) ?? [];
        const held = new Set(list);
        kept.set(configId, [...list, ...carried.filter((id) => !held.has(id))]);
      },
      answer: () => { resolve({ accepted: carried.length, duplicates: 0, limits: LIMITS }); },
      fail: (error) => { reject(error); },
    });
  });
  return {
    post,
    requests,
    sent: () => requests.map((request) => request.ids),
    stored: (configId = LAYOUT) => kept.get(configId) ?? [],
    succeed: async (index) => {
      requests[index]?.land();
      requests[index]?.answer();
      await tick();
    },
    fail: async (index, error = noAnswer()) => {
      requests[index]?.fail(error);
      await tick();
    },
  };
}

const FIONA: AuthUser = { id: "user-fiona", email: "", role: "planner", platformRole: "none", venueId: null, name: "Fiona" };
const MORAG: AuthUser = { ...FIONA, id: "user-morag", name: "Morag" };

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers();
  resetActionLogSyncForTests();
  useActionLogStore.getState().reset();
  useAuthStore.getState().setUser(null);
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  resetActionLogSyncForTests();
  _resetTokenGetterForTests();
  useAuthStore.getState().setUser(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a small tail goes at once while little of the layout's history is going up", () => {
  it.each([
    { label: "the earlier request lands first", order: [0, 1] },
    { label: "the later request lands before the earlier one", order: [1, 0] },
  ])("holds each change once, in order, when $label", async ({ order }) => {
    const server = standIn();
    open(LAYOUT, [entry(1)]);
    void save(server.post);
    append(entry(2));
    void save(server.post, 2);
    // Both in the air, the later with everything from the cursor on.
    expect(server.sent()).toEqual([ids(1), ids(1, 2)]);

    for (const index of order) await server.succeed(index);
    expect(server.stored()).toEqual(ids(1, 2));
    expect(cursor()).toBe(2);
    await tick(10 * MINUTE);
    expect(server.requests).toHaveLength(2);
  });

  it("records what both saves found when the earlier request fails and the later lands", async () => {
    const server = standIn();
    open(LAYOUT, [entry(1)]);
    void save(server.post);
    append(entry(2));
    void save(server.post, 2);
    await server.fail(0);
    await server.succeed(1);
    expect(server.stored()).toEqual(ids(1, 2));
    expect(cursor()).toBe(2);
  });

  it("loses nothing of ten saves in half a minute when the first request never gets an answer", async () => {
    const server = standIn();
    open(LAYOUT);
    for (const n of range(1, 10)) {
      append(entry(n));
      void save(server.post, n);
      if (n > 1) await server.succeed(server.requests.length - 1);
      await tick(2_900);
    }
    expect(server.stored()).toEqual(ids(...range(1, 10)));
    expect(cursor()).toBe(10);
  });

  it("goes beside a larger upload once the larger entry before it is recorded, never before", async () => {
    const server = standIn();
    open(LAYOUT, [large(1), entry(2), entry(3)]);
    void save(server.post);
    append(entry(4));
    void save(server.post, 2);
    // The larger entry is unsent still: what follows it may not overtake it.
    expect(server.sent()).toEqual([ids(1)]);

    await server.succeed(0);
    expect(server.sent()).toEqual([ids(1), ids(2, 3)]);
    append(entry(5));
    void save(server.post, 3);
    expect(server.sent()).toEqual([ids(1), ids(2, 3), ids(2, 3, 4, 5)]);

    // The later one lands first, then the larger upload's own last request.
    await server.succeed(2);
    await server.succeed(1);
    await tick(10 * MINUTE);
    expect(server.stored()).toEqual(ids(1, 2, 3, 4, 5));
    expect(cursor()).toBe(5);
  });

  /** An entry whose lone request body, at revision 1, is exactly `bytes`. */
  function ofRequestBytes(n: number, bytes: number): Action {
    const around = utf8ByteLength(JSON.stringify({ batchId: idOf(0), revision: 1, actions: [entry(n, "")] }));
    return entry(n, "a".repeat(bytes - around));
  }

  it.each([
    { label: "exactly half of what may go up at once", bytes: ACTION_LOG_AT_ONCE_BYTES / 2, requests: 3 },
    { label: "one byte more", bytes: ACTION_LOG_AT_ONCE_BYTES / 2 + 1, requests: 2 },
  ])("lets a second copy of a tail go at once beside the first only while both come to the bound: a tail of $label", ({ bytes, requests }) => {
    const server = standIn();
    open(LAYOUT, [ofRequestBytes(1, bytes)]);
    void save(server.post);
    expect(server.requests[0]?.bytes).toBe(bytes);
    // The second save goes at once while both copies come to the bound;
    // otherwise it starts the layout's one larger upload, and the third save
    // waits for that. With two copies at once, the third starts that upload.
    void save(server.post);
    void save(server.post);
    expect(server.requests).toHaveLength(requests);
  });

  it("starts the larger upload with a tail too large to go beside what is going up, and sends what a save finds meanwhile after it", async () => {
    const server = standIn();
    open(LAYOUT, [entry(1, "a".repeat(20_000))]);
    void save(server.post);
    append(entry(2));
    void save(server.post, 2);
    append(entry(3));
    void save(server.post, 3);
    // The first went at once; the second, with it, comes to more than the
    // bound, and goes as the layout's larger upload; the third waits for that.
    expect(server.sent()).toEqual([ids(1), ids(1, 2)]);
    await server.succeed(1);
    expect(server.sent()).toEqual([ids(1), ids(1, 2), ids(3)]);
    await server.succeed(2);
    await server.succeed(0);
    expect(server.stored()).toEqual(ids(1, 2, 3));
    expect(cursor()).toBe(3);
  });

  it.each([
    { label: "while its bytes may still be going up", after: -1, requests: 2 },
    { label: "once they have had time to go up at the slowest uplink", after: 0, requests: 3 },
  ])("counts a request that is only waiting for its answer as holding nothing back: $label", async ({ after, requests }) => {
    const server = standIn();
    const bytes = 20_000;
    open(LAYOUT, [ofRequestBytes(1, bytes)]);
    void save(server.post);
    await tick((bytes * 1000) / ACTION_LOG_SLOWEST_UPLINK_BYTES_PER_SECOND + after);
    // Beside the first, the second save's copy comes to more than the bound,
    // and starts the larger upload, which the third waits for. Once the first
    // only waits for its answer, the second goes at once and the third starts
    // that upload.
    append(entry(2));
    void save(server.post, 2);
    append(entry(3));
    void save(server.post, 3);
    expect(server.requests).toHaveLength(requests);
    expect(server.requests[0]?.signal?.aborted).toBe(false);
  });

  it("counts a request as going up no longer once it has been answered", async () => {
    const server = standIn();
    open(LAYOUT, [entry(1, "a".repeat(20_000))]);
    void save(server.post);
    await server.succeed(0);
    // Had the first still counted, the second would have started the larger
    // upload, and the third would have waited for it.
    append(entry(2, "a".repeat(20_000)));
    void save(server.post, 2);
    append(entry(3));
    void save(server.post, 3);
    expect(server.sent()).toEqual([ids(1), ids(2), ids(2, 3)]);
  });

  it("takes the stated batch limit into what fits", async () => {
    const server = standIn();
    const twoAtMost: ActionLogPost = async (configId, batch, signal) =>
      ({ ...await server.post(configId, batch, signal), limits: { ...LIMITS, batchActions: 2 } });
    open(LAYOUT, [entry(1)]);
    void save(twoAtMost);
    await server.succeed(0);

    append(entry(2), entry(3));
    void save(twoAtMost);
    void save(twoAtMost);
    expect(server.sent().slice(1)).toEqual([ids(2, 3), ids(2, 3)]);
    append(entry(4));
    void save(twoAtMost);
    void save(twoAtMost);
    // Three entries are two requests: one upload, its first request in the air.
    expect(server.sent().slice(3)).toEqual([ids(2, 3)]);
  });
});

describe("a larger tail goes one upload at a time, and an absorbed save gets one attempt after it", () => {
  it.each([
    { label: "gets no answer", error: noAnswer() },
    { label: "meets a failure of the server's", error: answered(503) },
    { label: "is refused for an ended session", error: answered(401) },
  ])("makes that attempt at once when the upload $label, the layout still open and no save after", async ({ error }) => {
    const server = standIn();
    open(LAYOUT, [large(1)]);
    void save(server.post);
    append(entry(2));
    void save(server.post, 2);
    append(entry(3));
    void save(server.post, 3);
    expect(server.sent()).toEqual([ids(1)]);

    await server.fail(0, error);
    await server.succeed(1);
    await server.succeed(2);
    expect(server.sent()).toEqual([ids(1), ids(1), ids(2, 3)]);
    expect(server.stored()).toEqual(ids(1, 2, 3));
    expect(cursor()).toBe(3);
  });

  it.each([
    { label: "a small tail", first: entry(1) },
    { label: "a larger tail", first: large(1) },
  ])("records $label when the layout closes during its upload and the upload fails before the next layout opens", async ({ first }) => {
    const server = standIn();
    open(LAYOUT, [first]);
    void save(server.post);
    // Closing sends the unsent tail again; the log stays until another opens.
    void save(server.post);
    await server.fail(0);
    await server.succeed(1);
    expect(server.stored()).toEqual(ids(1));
    open(OTHER_LAYOUT);
    await tick(10 * MINUTE);
    expect(server.requests).toHaveLength(2);
  });

  it("leaves out of that attempt what a request at once has recorded since", async () => {
    const server = standIn();
    open(LAYOUT, [large(1), entry(2)]);
    void save(server.post);
    append(entry(3));
    void save(server.post, 2);
    await server.succeed(0);
    append(entry(4));
    void save(server.post, 3);
    // The second save was absorbed with 1 to 3; the third went at once with 2 to 4.
    expect(server.sent()).toEqual([ids(1), ids(2), ids(2, 3, 4)]);
    await server.succeed(2);
    await server.succeed(1);
    await tick(10 * MINUTE);
    // Whatever else was sent lands too, the latest first: the server still holds the changes in the order they were made.
    for (let index = server.requests.length - 1; index > 2; index -= 1) await server.succeed(index);
    expect(server.stored()).toEqual(ids(1, 2, 3, 4));
    expect(cursor()).toBe(4);
    // Everything the absorbed save found is recorded: its attempt sends nothing.
    expect(server.sent()).toHaveLength(3);
  });

  it("is still one attempt: when it fails too, the next try waits its turn", async () => {
    const server = standIn();
    open(LAYOUT, [large(1)]);
    void save(server.post);
    append(entry(2));
    void save(server.post, 2);
    await server.fail(0);
    await server.fail(1);
    expect(server.requests).toHaveLength(2);
    await tick(4_999);
    expect(server.requests).toHaveLength(2);
    await tick(1);
    expect(server.sent()).toEqual([ids(1), ids(1), ids(1)]);
  });
});

describe("the order the server stores", () => {
  it("makes what a layout opened again records wait for a request from its earlier log", async () => {
    const server = standIn();
    open(LAYOUT, [entry(1), entry(2)]);
    void save(server.post);
    open(OTHER_LAYOUT);
    open(LAYOUT, [entry(3)]);
    void save(server.post, 2);
    // Landing first, the new log's entry would be stored before the two made before it.
    expect(server.sent()).toEqual([ids(1, 2)]);
    await server.succeed(0);
    await server.succeed(1);
    expect(server.stored()).toEqual(ids(1, 2, 3));
    expect(cursor()).toBe(1);
  });

  it("lets a layout opened again go on once the earlier log's request is given up", async () => {
    const server = standIn();
    open(LAYOUT, [entry(1)]);
    void save(server.post);
    open(OTHER_LAYOUT);
    open(LAYOUT, [entry(2)]);
    void save(server.post, 2);
    await tick(Math.ceil(actionLogAnswerWaitMs(server.requests[0]?.bytes ?? 0)));
    expect(server.requests[0]?.signal?.aborted).toBe(true);
    expect(server.sent()).toEqual([ids(1), ids(2)]);
    await server.succeed(1);
    expect(cursor()).toBe(1);
  });

  it("holds the first landing after a fold of the log, of a request from before it, ahead of everything the folded log sends", async () => {
    // A hundred entries go at once. Before they land the log reaches its cap,
    // and its oldest thousand, those among them, become one summary.
    const server = standIn();
    const before = 100;
    const last = MAX_ACTION_LOG_ENTRIES + 1;
    open(LAYOUT, range(1, before).map((n) => entry(n)));
    void save(server.post);
    expect(server.sent()).toEqual([ids(...range(1, before))]);
    append(...range(before + 1, last).map((n) => entry(n)));
    const summary = useActionLogStore.getState().entries[0];
    expect(summary?.intent).toBe("log.summarized");
    expect(cursor()).toBe(0);
    void save(server.post, 2);
    expect(server.requests).toHaveLength(1);

    for (let index = 0; index < server.requests.length; index += 1) await server.succeed(index);
    expect(server.stored()).toEqual([...ids(...range(1, before)), summary?.id, ...ids(...range(ACTION_LOG_FOLD_COUNT + 1, last))]);
    expect(cursor()).toBe(useActionLogStore.getState().entries.length);
  });

  interface Refusing {
    readonly post: ActionLogPost;
    readonly requested: readonly (readonly string[])[];
    readonly stored: readonly string[];
    /** Answers request `index`, then lets the sender go on. */
    readonly answer: (index: number) => Promise<void>;
  }

  /** A server that refuses one entry for good, whatever request carries it. */
  function refusing(refused: Action, details: unknown): Refusing {
    const requested: (readonly string[])[] = [];
    const stored: string[] = [];
    const answers: (() => void)[] = [];
    return {
      requested,
      stored,
      answer: async (index) => {
        answers[index]?.();
        await tick();
      },
      post: (_configId, batch) => new Promise((resolve, reject) => {
        const carried = batch.actions.map((action) => action.id);
        requested.push(carried);
        answers.push(() => {
          if (carried.includes(refused.id)) {
            reject(answered(400, LIMITS, carried.length > 1 ? details : undefined));
            return;
          }
          for (const id of carried) if (!stored.includes(id)) stored.push(id);
          resolve({ accepted: carried.length, duplicates: 0, limits: LIMITS });
        });
      }),
    };
  }

  function expectSetAsideOnce(refused: Action): void {
    expect(useActionLogStore.getState().setAside.map((item) => [item.action.id, item.reason])).toEqual([[refused.id, "refused"]]);
    expect(warn).toHaveBeenCalledTimes(1);
  }

  it.each([
    { label: "by name", details: [{ code: "custom", message: "refused", path: ["actions", 1] }] },
    { label: "without a name", details: undefined },
  ])("sets an entry refused $label aside once when two requests in the air carry it, and records the rest", async ({ details }) => {
    const refused = entry(2, { notes: "refused" });
    const server = refusing(refused, details);
    open(LAYOUT, [entry(1), refused]);
    void save(server.post);
    append(entry(3));
    void save(server.post, 2);
    expect(server.requested).toEqual([ids(1, 2), ids(1, 2, 3)]);

    // Each request answered in turn, with those the answers bring.
    for (let index = 0; index < server.requested.length; index += 1) await server.answer(index);
    expect(server.stored).toEqual(ids(1, 3));
    expectSetAsideOnce(refused);
    expect(cursor()).toBe(3);
  });

  it("does not send again an entry another request's refusal has set aside meanwhile", async () => {
    const refused = entry(2, { notes: "refused" });
    const server = refusing(refused, undefined);
    open(LAYOUT, [entry(1), refused]);
    void save(server.post);
    append(entry(3));
    void save(server.post, 2);
    // The first request's refusal names nothing: its entries go one by one, and the second is refused alone.
    for (const index of [0, 2, 3]) await server.answer(index);
    expectSetAsideOnce(refused);
    // The second request is refused the same way, and goes one by one past the entry already set aside.
    for (const index of [1, 4, 5]) await server.answer(index);
    expect(server.requested).toEqual([ids(1, 2), ids(1, 2, 3), ids(1), ids(2), ids(1), ids(3)]);
    expect(server.stored).toEqual(ids(1, 3));
    expectSetAsideOnce(refused);
    expect(cursor()).toBe(3);
  });
});

describe("the wait for an answer is tied to the size", () => {
  it.each([
    { bytes: 0, wait: 25_000 },
    { bytes: 2_000, wait: 26_000 },
    { bytes: 50_000, wait: 50_000 },
    { bytes: 70_000, wait: 60_000 },
    { bytes: 2_000_000, wait: 60_000 },
  ])("gives $bytes bytes $wait ms", ({ bytes, wait }) => {
    expect(actionLogAnswerWaitMs(bytes)).toBe(wait);
  });

  it.each([
    { label: "a small request", first: entry(1), atLeast: 25_000, atMost: 25_200 },
    { label: "one of twenty thousand bytes", first: entry(1, "a".repeat(20_000)), atLeast: 35_000, atMost: 35_200 },
    { label: "a larger entry", first: large(1), atLeast: 60_000, atMost: 60_000 },
  ])("gives up and aborts $label when its wait is over, and not before", async ({ first, atLeast, atMost }) => {
    const server = standIn();
    open(LAYOUT, [first]);
    void save(server.post);
    const wait = Math.floor(actionLogAnswerWaitMs(server.requests[0]?.bytes ?? 0));
    expect(wait).toBeGreaterThanOrEqual(atLeast);
    expect(wait).toBeLessThanOrEqual(atMost);
    await tick(wait - 1);
    expect(server.requests[0]?.signal?.aborted).toBe(false);
    await tick(2);
    expect(server.requests[0]?.signal?.aborted).toBe(true);
  });
});

describe("a request given up makes the ones after it smaller", () => {
  /** An entry of thirty thousand bytes and a little more. */
  function piece(n: number): Action {
    return entry(n, "a".repeat(30_000));
  }

  it("halves what one request carries after each one given up, down to 64 kB, and still sends an entry larger than that whole", async () => {
    const server = standIn();
    open(LAYOUT, [...range(1, 10).map(piece), large(11)]);
    const carried: (readonly string[])[] = [];
    // Each request in turn gets no answer and is given up; the next save sends the tail again.
    for (const revision of [1, 2, 3, 4]) {
      void save(server.post, revision);
      const last = server.requests.at(-1);
      carried.push(last?.ids ?? []);
      await tick(Math.ceil(actionLogAnswerWaitMs(last?.bytes ?? 0)));
      expect(last?.signal?.aborted).toBe(true);
    }
    // About 256 kB, then 128, then 64, and 64 again.
    expect(carried).toEqual([ids(...range(1, 8)), ids(1, 2, 3, 4), ids(1, 2), ids(1, 2)]);

    void save(server.post, 5);
    for (let index = 4; index < server.requests.length; index += 1) await server.succeed(index);
    expect(server.sent().slice(4)).toEqual([ids(1, 2), ids(3, 4), ids(5, 6), ids(7, 8), ids(9, 10), ids(11)]);
    expect(server.stored()).toEqual(ids(...range(1, 11)));
  });
});

describe("a failed upload is tried again without a save", () => {
  interface Failing {
    readonly post: ActionLogPost;
    /** When each request was sent, in ms from the start. */
    readonly at: readonly number[];
    readonly carried: readonly (readonly string[])[];
  }

  /** Every request fails as soon as it is sent. */
  function failing(error: () => Error = noAnswer): Failing {
    const start = Date.now();
    const at: number[] = [];
    const carried: (readonly string[])[] = [];
    return {
      at,
      carried,
      post: (_configId, batch) => {
        at.push(Date.now() - start);
        carried.push(batch.actions.map((action) => action.id));
        return Promise.reject(error());
      },
    };
  }

  it("after 5, 10, 20, 40, 60 and 60 seconds, and then not until the next save", async () => {
    expect(ACTION_LOG_RETRY_WAITS_MS).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000]);
    const server = failing();
    open(LAYOUT, [entry(1)]);
    void save(server.post);
    await tick(60 * MINUTE);
    expect(server.at).toEqual([0, 5_000, 15_000, 35_000, 75_000, 135_000, 195_000]);
    expect(vi.getTimerCount()).toBe(0);
    void save(server.post);
    expect(server.at).toHaveLength(8);
  });

  it.each([
    { label: "no answer", error: noAnswer },
    { label: "a post that throws", error: () => new Error("thrown") },
    { label: "a 408", error: () => answered(408) },
    { label: "a 500 that states no limits", error: () => answered(500) },
    { label: "a gateway's 503", error: () => answered(503) },
  ])("after $label", async ({ error }) => {
    const server = failing(error);
    open(LAYOUT, [entry(1)]);
    void save(server.post);
    await tick(5_000);
    expect(server.at).toEqual([0, 5_000]);
  });

  it.each([
    { label: "an ended session", error: () => answered(401) },
    { label: "a lost access", error: () => answered(403) },
    { label: "a deleted layout", error: () => answered(404) },
    { label: "the rate limit", error: () => answered(429) },
    { label: "the rate limit from an answer that states limits", error: () => answered(429, LIMITS) },
    { label: "a refusal from an API that states no limits", error: () => answered(400, undefined, [{ path: ["actions", 0], message: "too large" }]) },
    { label: "a too-large answer that states no limits", error: () => answered(413) },
    { label: "a refusal of the request itself", error: () => answered(400, LIMITS, [{ path: ["revision"], message: "refused" }]) },
  ])("never after $label: the next save sends the same entries", async ({ error }) => {
    const server = failing(error);
    open(LAYOUT, [entry(1)]);
    void save(server.post);
    await tick(60 * MINUTE);
    expect(server.at).toEqual([0]);
    expect(vi.getTimerCount()).toBe(0);
    expect(useActionLogStore.getState().setAside).toEqual([]);

    const next = standIn();
    void save(next.post);
    await next.succeed(0);
    expect(next.stored()).toEqual(ids(1));
  });

  it("a save sends at once in place of the waiting try, and starts the count again", async () => {
    const server = failing();
    open(LAYOUT, [entry(1)]);
    void save(server.post);
    // The second try has been made and the third waits.
    await tick(18_000);
    append(entry(2));
    void save(server.post, 2);
    await tick(40_000);
    expect(server.at).toEqual([0, 5_000, 15_000, 18_000, 23_000, 33_000, 53_000]);
    expect(server.carried.slice(3)).toEqual([ids(1, 2), ids(1, 2), ids(1, 2), ids(1, 2)]);
  });

  it("keeps one try waiting for the layout, however many of its requests fail", async () => {
    const server = standIn();
    open(LAYOUT, [entry(1)]);
    void save(server.post);
    append(entry(2));
    void save(server.post, 2);
    append(entry(3));
    void save(server.post, 3);
    for (const index of [0, 1, 2]) await server.fail(index);
    expect(vi.getTimerCount()).toBe(1);
    await tick(5_000);
    expect(server.sent().slice(3)).toEqual([ids(1, 2, 3)]);
  });

  it("drops the waiting try when a later request shows that only a save can help", async () => {
    const server = standIn();
    open(LAYOUT, [entry(1)]);
    void save(server.post);
    append(entry(2));
    void save(server.post, 2);
    await server.fail(0, answered(503));
    await server.fail(1, answered(429));
    await tick(60 * MINUTE);
    expect(server.requests).toHaveLength(2);
  });

  it("still tries a later save's request that gets no answer when an earlier save's request is refused for an ended session", async () => {
    const server = standIn();
    open(LAYOUT, [entry(1)]);
    void save(server.post);
    append(entry(2));
    void save(server.post, 2);
    expect(server.sent()).toEqual([ids(1), ids(1, 2)]);
    // The earlier request's sign-in ran out on its way: that says nothing of the later one's.
    await server.fail(0, answered(401));
    await tick(Math.ceil(actionLogAnswerWaitMs(server.requests[1]?.bytes ?? 0)));
    expect(server.requests[1]?.signal?.aborted).toBe(true);
    await tick(5_000);
    expect(server.sent().slice(2)).toEqual([ids(1, 2)]);
  });

  it("tries a larger tail again as one upload", async () => {
    const server = standIn();
    open(LAYOUT, [large(1), large(2)]);
    void save(server.post);
    await server.succeed(0);
    await server.fail(1);
    await tick(5_000);
    expect(server.sent()).toEqual([ids(1), ids(2), ids(2)]);
    await server.succeed(2);
    expect(server.stored()).toEqual(ids(1, 2));
    expect(vi.getTimerCount()).toBe(0);
  });

  describe("and ends", () => {
    /** One save whose request failed, so that a try waits. */
    async function waitingTry(): Promise<StandIn> {
      const server = standIn();
      open(LAYOUT, [entry(1)]);
      void save(server.post);
      await server.fail(0);
      expect(vi.getTimerCount()).toBe(1);
      return server;
    }

    it("when another request has recorded everything", async () => {
      const server = standIn();
      open(LAYOUT, [entry(1)]);
      void save(server.post);
      void save(server.post);
      await server.fail(0);
      await server.succeed(1);
      expect(vi.getTimerCount()).toBe(0);
      // Made since, and not yet saved: this entry waits for its own save.
      append(entry(2));
      await tick(60 * MINUTE);
      expect(server.requests).toHaveLength(2);
    });

    it("when another layout opens, and leaves that layout's unsaved entries alone", async () => {
      const server = await waitingTry();
      open(OTHER_LAYOUT, [entry(10)]);
      await tick(60 * MINUTE);
      expect(server.requests).toHaveLength(1);
    });

    it("when the same layout is opened again as a new log", async () => {
      const server = await waitingTry();
      open(OTHER_LAYOUT);
      open(LAYOUT, [entry(2)]);
      await tick(60 * MINUTE);
      expect(server.requests).toHaveLength(1);
    });

    it("when the log is reset", async () => {
      const server = await waitingTry();
      useActionLogStore.getState().reset();
      await tick(60 * MINUTE);
      expect(server.requests).toHaveLength(1);
    });

    it("when the person goes, and a request of theirs that fails after that starts none", async () => {
      const server = await waitingTry();
      void save(server.post);
      endActionLogRetries();
      await server.fail(1);
      await tick(60 * MINUTE);
      expect(server.requests).toHaveLength(2);
    });
  });
});

describe("what goes without a save of its own ends where its save found the log's end", () => {
  it("leaves a change recorded between a failed upload and its try to its own save", async () => {
    const server = standIn();
    open(LAYOUT, [entry(1)]);
    void save(server.post);
    await server.fail(0);
    append(entry(2));
    await tick(5_000);
    expect(server.sent()).toEqual([ids(1), ids(1)]);
    await server.succeed(1);
    await tick(60 * MINUTE);
    expect(server.requests).toHaveLength(2);

    void save(server.post, 2);
    expect(server.sent().slice(2)).toEqual([ids(2)]);
    await server.succeed(2);
    expect(server.stored()).toEqual(ids(1, 2));
  });

  it.each([
    { label: "lands", settle: (server: StandIn) => server.succeed(0), attempt: [ids(2)] },
    { label: "fails", settle: (server: StandIn) => server.fail(0), attempt: [ids(1), ids(2)] },
  ])("leaves a change recorded after an absorbed save out of that save's attempt when the upload before it $label", async ({ settle, attempt }) => {
    const server = standIn();
    open(LAYOUT, [large(1)]);
    void save(server.post);
    append(entry(2));
    void save(server.post, 2);
    append(entry(3));
    await settle(server);
    for (const index of range(1, attempt.length)) await server.succeed(index);
    await tick(60 * MINUTE);
    expect(server.sent()).toEqual([ids(1), ...attempt]);

    void save(server.post, 3);
    expect(server.sent().at(-1)).toEqual(ids(3));
    await server.succeed(server.requests.length - 1);
    expect(server.stored()).toEqual(ids(1, 2, 3));
  });

  it("sends nothing once a fold has taken the save's last entry into a summary, and leaves everything to the next save", async () => {
    const server = standIn();
    open(LAYOUT, range(1, 400).map((n) => entry(n)));
    void save(server.post);
    await server.fail(0);
    append(...range(401, MAX_ACTION_LOG_ENTRIES + 1).map((n) => entry(n)));
    await tick(60 * MINUTE);
    expect(server.requests).toHaveLength(1);
    expect(vi.getTimerCount()).toBe(0);

    void save(server.post, 2);
    const summary = useActionLogStore.getState().entries[0];
    expect(summary?.intent).toBe("log.summarized");
    expect(server.sent()[1]?.slice(0, 2)).toEqual([summary?.id, idOf(ACTION_LOG_FOLD_COUNT + 1)]);
  });

  it("sends a fold's summary and the rest up to the save's last entry when the log still holds that one", async () => {
    const server = standIn();
    open(LAYOUT, range(1, 1_200).map((n) => entry(n)));
    useActionLogStore.getState().markSent(900);
    void save(server.post);
    expect(server.sent()).toEqual([ids(...range(901, 1_200))]);
    await server.fail(0);
    append(...range(1_201, MAX_ACTION_LOG_ENTRIES + 1).map((n) => entry(n)));
    await tick(5_000);
    const summary = useActionLogStore.getState().entries[0];
    expect(server.sent()[1]).toEqual([summary?.id, ...ids(...range(ACTION_LOG_FOLD_COUNT + 1, 1_200))]);
    await server.succeed(1);
    expect(cursor()).toBe(1 + 1_200 - ACTION_LOG_FOLD_COUNT);
    await tick(60 * MINUTE);
    expect(server.requests).toHaveLength(2);
  });

  it("gives an absorbed save its attempt with its own copy when a fold has changed the log since, ahead of the folded log", async () => {
    const server = standIn();
    open(LAYOUT, [large(1), ...range(2, 400).map((n) => entry(n))]);
    void save(server.post);
    append(entry(401));
    void save(server.post, 2);
    append(...range(402, MAX_ACTION_LOG_ENTRIES + 1).map((n) => entry(n)));
    const summary = useActionLogStore.getState().entries[0];
    expect(summary?.intent).toBe("log.summarized");
    for (const index of [0, 1, 2]) await server.succeed(index);
    await tick(60 * MINUTE);
    expect(server.sent()).toEqual([ids(1), ids(...range(2, 400)), ids(401)]);

    void save(server.post, 3);
    for (let index = 3; index < server.requests.length; index += 1) await server.succeed(index);
    expect(server.stored()).toEqual([...ids(...range(1, 401)), summary?.id, ...ids(...range(ACTION_LOG_FOLD_COUNT + 1, MAX_ACTION_LOG_ENTRIES + 1))]);
    expect(cursor()).toBe(useActionLogStore.getState().entries.length);
  });
});

describe("what one person's save found is not sent in another's session", () => {
  it("gives an absorbed save no attempt once someone else has signed in", async () => {
    const server = standIn();
    useAuthStore.getState().setUser(FIONA);
    open(LAYOUT, [large(1)]);
    void save(server.post);
    append(entry(2));
    void save(server.post, 2);
    useAuthStore.getState().setUser(null);
    useAuthStore.getState().setUser(MORAG);
    // The first upload gets no answer: the end of its wait would have sent the rest.
    await tick(ACTION_LOG_UPLOAD_TIMEOUT_MS);
    expect(server.requests[0]?.signal?.aborted).toBe(true);
    await tick(60 * MINUTE);
    expect(server.sent()).toEqual([ids(1)]);
  });

  it("still makes the attempt with nobody signed in, as the last request of a closing planner goes", async () => {
    const server = standIn();
    useAuthStore.getState().setUser(FIONA);
    open(LAYOUT, [large(1)]);
    void save(server.post);
    append(entry(2));
    void save(server.post, 2);
    useAuthStore.getState().setUser(null);
    await server.fail(0);
    expect(server.sent()).toEqual([ids(1), ids(1)]);
  });

  it("sends nothing more of an upload once someone else's sign-in is being checked, before the API has said who it is", async () => {
    const server = standIn();
    useAuthStore.getState().beginAccessCheck("", "first-sign-in");
    useAuthStore.getState().confirmUser(FIONA);
    open(LAYOUT, [large(1), entry(2)]);
    void save(server.post);
    // The first person signs out in another tab and the second signs in: the
    // second's sign-in is in use for every request from now on, though nobody
    // is confirmed yet.
    useAuthStore.getState().setUser(null);
    useAuthStore.getState().beginAccessCheck("", "second-sign-in");
    await server.succeed(0);
    await tick(60 * MINUTE);
    expect(server.sent()).toEqual([ids(1)]);
  });

  it("sends nothing in the moment before the page has noticed that someone else has taken this person's place", async () => {
    const server = standIn();
    // Whom the sign-in provider's token speaks for, at once; the auth store learns of it later.
    let bearer: string | null = "first-sign-in";
    setTokenGetter(() => Promise.resolve("token"), () => bearer);
    useAuthStore.getState().beginAccessCheck("", "first-sign-in");
    useAuthStore.getState().confirmUser(FIONA);
    open(LAYOUT, [large(1), entry(2)]);
    void save(server.post);
    bearer = "second-sign-in";
    await server.succeed(0);
    append(entry(3));
    void save(server.post, 2);
    await tick(60 * MINUTE);
    expect(server.sent()).toEqual([ids(1)]);

    // With nobody signed in it still goes, as the planner closes.
    bearer = null;
    void save(server.post, 3);
    expect(server.sent()).toEqual([ids(1), ids(2, 3)]);
  });

  it("drops what was kept with nobody signed in once the next sign-in is being checked", async () => {
    const server = standIn();
    open(LAYOUT, [large(1)]);
    void save(server.post);
    append(entry(2));
    void save(server.post, 2);
    open(OTHER_LAYOUT);
    useAuthStore.getState().beginAccessCheck("", "next-sign-in");
    open(LAYOUT, [entry(3)]);
    void save(server.post, 3);
    await server.fail(0);
    expect(server.sent()).toEqual([ids(1), ids(3)]);
  });

  it("goes on with the upload when the same person signs in again, while that sign-in is being checked", async () => {
    const server = standIn();
    useAuthStore.getState().beginAccessCheck("", "first-sign-in");
    useAuthStore.getState().confirmUser(FIONA);
    open(LAYOUT, [large(1), entry(2)]);
    void save(server.post);
    useAuthStore.getState().setUser(null);
    useAuthStore.getState().beginAccessCheck("", "first-sign-in");
    await server.succeed(0);
    expect(server.sent()).toEqual([ids(1), ids(2)]);
  });

  it("drops what was kept for the person before when the next one saves the layout during the same upload", async () => {
    const server = standIn();
    useAuthStore.getState().setUser(FIONA);
    open(LAYOUT, [large(1)]);
    void save(server.post);
    append(entry(2));
    void save(server.post, 2);
    open(OTHER_LAYOUT);
    useAuthStore.getState().setUser(MORAG);
    open(LAYOUT, [entry(3)]);
    void save(server.post, 3);
    await server.fail(0);
    expect(server.sent()).toEqual([ids(1), ids(3)]);
  });
});

describe("nothing here reaches or holds up the save it rides beside", () => {
  it.each([
    { label: "is recorded", settle: (server: StandIn) => server.succeed(0) },
    { label: "is refused for good", settle: (server: StandIn) => server.fail(0, answered(400, LIMITS, [{ path: ["actions", 0], message: "refused" }])) },
  ])("settles without throwing when a listener of the store throws as an entry $label", async ({ settle }) => {
    const server = standIn();
    open(LAYOUT, [entry(1)]);
    const unsubscribe = useActionLogStore.subscribe(() => { throw new Error("a listener's own fault"); });
    try {
      const saving = save(server.post);
      const outcome = saving.then(() => "settled", () => "threw");
      await settle(server);
      expect(await outcome).toBe("settled");
    } finally {
      unsubscribe();
    }
  });

  it("measures no more than one request's worth of a long tail when a save is absorbed", () => {
    const server = standIn();
    open(LAYOUT, range(1, 3_000).map((n) => entry(n)));
    void save(server.post);
    const stringify = vi.spyOn(JSON, "stringify");
    void save(server.post, 2);
    const measured = stringify.mock.calls.length;
    stringify.mockRestore();
    expect(server.requests).toHaveLength(1);
    expect(measured).toBeLessThanOrEqual(ACTION_LOG_MAX_BATCH + 2);
  });
});

describe("whatever order saves, landings, failures and folds come in", () => {
  function random(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let mixed = Math.imul(state ^ (state >>> 15), state | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
    };
  }

  interface Unruly {
    readonly post: ActionLogPost;
    readonly stored: () => readonly string[];
    /** The server keeps these, as a request that lands makes it. */
    readonly keep: (landed: readonly string[]) => void;
    /** From now on every request lands and is answered. */
    readonly heal: () => void;
    /** The most requests that were in the air together. */
    readonly most: () => number;
  }

  /** A server whose requests land late, fail, or land and lose their answer,
   *  by a seeded stream. It keeps each id once, in the order requests land. */
  function unruly(next: () => number): Unruly {
    const stored: string[] = [];
    const held = new Set<string>();
    let healthy = false;
    let inTheAir = 0;
    let most = 0;
    const keep = (landed: readonly string[]): void => {
      for (const id of landed) {
        if (held.has(id)) continue;
        held.add(id);
        stored.push(id);
      }
    };
    return {
      stored: () => stored,
      keep,
      heal: () => { healthy = true; },
      most: () => most,
      post: (_configId, batch, signal) => new Promise((resolve, reject) => {
        inTheAir += 1;
        most = Math.max(most, inTheAir);
        const landed = batch.actions.map((action) => action.id);
        const fate = healthy ? 1 : next();
        const landsAfter = healthy ? 10 : 20 + Math.floor(next() * 6_000);
        signal?.addEventListener("abort", () => { inTheAir -= 1; });
        if (fate < 0.06) return; // never lands, and no answer ever
        setTimeout(() => {
          if (fate < 0.3) {
            inTheAir -= 1;
            reject(fate < 0.18 ? answered(503) : noAnswer());
            return;
          }
          keep(landed);
          if (fate < 0.36) return; // landed, and no answer ever
          inTheAir -= 1;
          if (fate < 0.5) reject(noAnswer()); // landed, and the answer was lost
          else resolve({ accepted: landed.length, duplicates: 0, limits: LIMITS });
        }, landsAfter);
      }),
    };
  }

  interface Folds {
    readonly append: (action: Action) => void;
    /** The changes an entry of the log stands for: itself, or those a summary took in. */
    readonly partsOf: (id: string) => readonly string[];
    /** How many times the log has folded. */
    readonly count: () => number;
  }

  function watchFolds(): Folds {
    const parts = new Map<string, readonly string[]>();
    const partsOf = (id: string): readonly string[] => parts.get(id)?.flatMap((part) => partsOf(part)) ?? [id];
    return {
      partsOf,
      count: () => parts.size,
      append: (action) => {
        const before = useActionLogStore.getState().entries;
        useActionLogStore.getState().append(action);
        const after = useActionLogStore.getState().entries;
        const [head] = after;
        if (after.length <= before.length && head !== undefined) {
          parts.set(head.id, before.slice(0, before.length + 2 - after.length).map((item) => item.id));
        }
      },
    };
  }

  interface Run {
    /** Entries the log holds before the run, and how many of them are recorded. */
    readonly entries: number;
    readonly sent: number;
    /** Entries recorded in one go between two saves, the first's request in
     *  the air: enough of them, and the log folds beside that request. */
    readonly burst: number;
    /** The layout closes, and another opens, right after the last save, which
     *  comes during a larger upload: nothing is tried again after that. */
    readonly closes: boolean;
  }

  const FROM_NOTHING = { entries: 0, sent: 0, burst: 0 };

  /** One seeded run, checked as it goes and at its end. */
  async function play(seed: number, run: Run): Promise<{ readonly folds: number; readonly most: number }> {
    const next = random(seed);
    const folds = watchFolds();
    const server = unruly(next);
    resetActionLogSyncForTests();
    useActionLogStore.getState().reset();
    open(LAYOUT);
    let made = 0;
    const record = (make: (n: number) => Action): void => {
      made += 1;
      folds.append(make(made));
    };
    const recordMany = (count: number): void => { for (let n = 0; n < count; n += 1) record((number) => entry(number)); };
    recordMany(run.entries);
    // What was recorded before this run began is on the server already.
    server.keep(ids(...range(1, run.sent)));
    useActionLogStore.getState().markSent(run.sent);

    // What a request carries in a save's name that was recorded after that save.
    const tooEarly: string[] = [];
    const saveNow = (revision: number): void => {
      const found = new Set(range(1, made).map(idOf));
      void save((configId, batch, signal) => {
        tooEarly.push(...batch.actions.flatMap((action) => folds.partsOf(action.id)).filter((id) => !found.has(id)));
        return server.post(configId, batch, signal);
      }, revision);
    };

    if (run.burst > 0) {
      saveNow(0);
      await tick(Math.floor(next() * 1_500));
      recordMany(run.burst);
      saveNow(0);
    }
    const steps = 25 + Math.floor(next() * 25);
    for (let step = 0; step < steps; step += 1) {
      const roll = next();
      if (roll < 0.5) record(next() < 0.12 ? large : (n) => entry(n));
      else if (roll < 0.9) saveNow(step);
      await tick(Math.floor(next() * 3_000));
      // The cursor passes nothing the server does not hold.
      const { entries, sentCount } = useActionLogStore.getState();
      const held = new Set(server.stored());
      const passed = entries.slice(0, sentCount).filter((item) => !held.has(item.id) && !folds.partsOf(item.id).every((id) => held.has(id)));
      expect(passed, `seed ${String(seed)}, step ${String(step)}`).toEqual([]);
    }
    if (run.closes) {
      record(large);
      saveNow(steps);
      record((n) => entry(n));
    }
    server.heal();
    saveNow(steps);
    if (run.closes) open(OTHER_LAYOUT);
    await tick(10 * MINUTE);

    const label = `seed ${String(seed)}`;
    expect(tooEarly, label).toEqual([]);
    const numbers = new Map(range(1, made).map((n) => [idOf(n), n]));
    const order = server.stored().flatMap((id) => numbers.get(id) ?? []);
    expect(order, label).toEqual([...new Set(order)].sort((a, b) => a - b));
    // Each change is held by itself, or inside a summary that is.
    const covered = new Set(server.stored().flatMap((id) => folds.partsOf(id)));
    expect([...numbers.keys()].filter((id) => !covered.has(id)), label).toEqual([]);
    const { entries, sentCount } = useActionLogStore.getState();
    if (!run.closes) expect(sentCount, label).toBe(entries.length);
    return { folds: folds.count(), most: server.most() };
  }

  it("ends with every change on the server, once and in order", async () => {
    let most = 0;
    for (const seed of range(1, 120)) most = Math.max(most, (await play(seed, { ...FROM_NOTHING, closes: false })).most);
    // The runs do have requests in the air together.
    expect(most).toBeGreaterThan(2);
  }, 120_000);

  it("does so when the layout closes right after a last save that came during a larger upload", async () => {
    for (const seed of range(1, 60)) await play(seed, { ...FROM_NOTHING, closes: true });
  }, 120_000);

  it.each([
    { where: "past", sent: MAX_ACTION_LOG_ENTRIES - 7 },
    { where: "inside", sent: ACTION_LOG_FOLD_COUNT - 100 },
  ])("does so for a log that folds on the way with its cursor $where the fold", async ({ sent }) => {
    let folded = 0;
    for (const seed of range(1, 12)) {
      const { folds } = await play(seed, { entries: MAX_ACTION_LOG_ENTRIES - 4, sent, burst: 0, closes: seed % 2 === 0 });
      if (folds > 0) folded += 1;
    }
    expect(folded).toBeGreaterThan(8);
  }, 120_000);

  it("does so for a log that folds beside a request in the air", async () => {
    // A hundred and fifty unsent, few enough to go at once, so that the request
    // in the air is one that went at once.
    const entries = ACTION_LOG_FOLD_COUNT + 50;
    for (const seed of range(1, 40)) {
      const { folds } = await play(seed, { entries, sent: ACTION_LOG_FOLD_COUNT - 100, burst: MAX_ACTION_LOG_ENTRIES - entries + 1 + (seed % 5), closes: seed % 2 === 0 });
      expect(folds).toBeGreaterThan(0);
    }
  }, 120_000);
});
