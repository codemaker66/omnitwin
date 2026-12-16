import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ACTION_LOG_MAX_BATCH,
  ACTION_LOG_MAX_REQUEST_BYTES,
  ACTION_MAX_BYTES,
  ActionLogBatchSchema,
  storedJsonBytes,
  utf8ByteLength,
  type Action,
  type ActionLogBatch,
} from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import {
  ACTION_LOG_PACK_BYTES,
  ACTION_LOG_UPLOAD_TIMEOUT_MS,
  flushActionLog,
  resetActionLogSyncForTests,
  type ActionLogLimits,
  type ActionLogPost,
} from "../action-log-sync.js";
import { useActionLogStore } from "../action-log-store.js";

// ---------------------------------------------------------------------------
// Who decides that an entry can never be recorded: the server, by what it
// answers, never the planner's own copy of the schema. And what a larger tail
// does: one upload at a time per layout, packed small, with a console line for
// every entry the planner gives up on. A tail that fits one request, and the
// tries made without a save, are action-log-sync-sending.test.ts.
// ---------------------------------------------------------------------------

const LIMITS: ActionLogLimits = { actionBytes: ACTION_MAX_BYTES, requestBytes: ACTION_LOG_MAX_REQUEST_BYTES, batchActions: ACTION_LOG_MAX_BATCH };
const LAYOUT = "00000000-0000-4000-8000-00000000a001";
const OTHER_LAYOUT = "00000000-0000-4000-8000-00000000a002";

function entry(n: number, payload: Action["payload"] = { n }): Action {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    actor: { kind: "operator" },
    intent: "object.place",
    payload,
    inverse: { n },
    provenance: { surface: "planner" },
    ts: "2026-12-10T10:00:00.000Z",
  };
}

/** An entry larger than one request's usual load: it goes alone, and a tail
 *  that holds it goes one upload at a time. */
function large(n: number): Action {
  return entry(n, { pieces: "a".repeat(300_000) });
}

function open(configId: string, actions: readonly Action[]): void {
  useActionLogStore.getState().beginLog(configId);
  for (const action of actions) useActionLogStore.getState().append(action);
}

function bodyOf(batch: ActionLogBatch): string {
  return JSON.stringify(batch);
}

/** The new API, as its route answers: its limits stated on every answer, a
 *  body over the request limit refused whole (413), a batch its schema
 *  refuses answered 400 naming the entries, anything else recorded. */
function newApi(recorded: string[], limits: ActionLogLimits = LIMITS): ActionLogPost {
  return vi.fn<ActionLogPost>((_configId, batch) => {
    const body = bodyOf(batch);
    if (utf8ByteLength(body) > limits.requestBytes) {
      return Promise.reject(new ApiError(413, "Request body is too large", "PAYLOAD_TOO_LARGE", undefined, { error: "Request body is too large", code: "PAYLOAD_TOO_LARGE", limits }));
    }
    const parsed = ActionLogBatchSchema.safeParse(JSON.parse(body));
    if (!parsed.success) {
      const details = parsed.error.issues.slice(0, 5);
      return Promise.reject(new ApiError(400, "Invalid action batch", "VALIDATION_ERROR", details, { error: "Invalid action batch", code: "VALIDATION_ERROR", details, limits }));
    }
    recorded.push(...parsed.data.actions.map((action) => action.id));
    return Promise.resolve({ accepted: parsed.data.actions.length, duplicates: 0, limits });
  });
}

/** Master's route before this change: no limits stated, a 64 KiB cap counted
 *  in UTF-16 units, the same 2,000,000-byte body limit. */
function oldApi(recorded: string[]): ActionLogPost {
  return vi.fn<ActionLogPost>((_configId, batch) => {
    const body = bodyOf(batch);
    if (new TextEncoder().encode(body).length > 2_000_000) {
      return Promise.reject(new ApiError(413, "Request body is too large", "PAYLOAD_TOO_LARGE", undefined, { error: "Request body is too large", code: "PAYLOAD_TOO_LARGE" }));
    }
    const refused = batch.actions.findIndex((action) => JSON.stringify(action).length > 64 * 1024);
    if (refused >= 0) {
      const details = [{ code: "custom", message: "action exceeds 65536 serialized bytes", path: ["actions", refused] }];
      return Promise.reject(new ApiError(400, "Invalid action batch", "VALIDATION_ERROR", details, { error: "Invalid action batch", code: "VALIDATION_ERROR", details }));
    }
    recorded.push(...batch.actions.map((action) => action.id));
    return Promise.resolve({ accepted: batch.actions.length, duplicates: 0 });
  });
}

function requests(post: ActionLogPost): readonly (readonly string[])[] {
  return vi.mocked(post).mock.calls.map(([, batch]) => batch.actions.map((action) => action.id));
}

function aside(): readonly { readonly configId: string; readonly id: string; readonly reason: string }[] {
  return useActionLogStore.getState().setAside.map((item) => ({ configId: item.configId, id: item.action.id, reason: item.reason }));
}

let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetActionLogSyncForTests();
  useActionLogStore.getState().reset();
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  // A failed upload leaves its next try waiting on a timer.
  resetActionLogSyncForTests();
  vi.restoreAllMocks();
});

describe("the server decides what can never be recorded", () => {
  it("sets aside the entry a refusal names and sends the rest in the same save", async () => {
    const nul = entry(2, { notes: "Table 5\u0000" });
    open(LAYOUT, [entry(1), nul, entry(3)]);
    const recorded: string[] = [];
    const post = newApi(recorded);

    await flushActionLog({ revision: 1, post });

    expect(recorded).toEqual([entry(1).id, entry(3).id]);
    expect(requests(post)).toEqual([[entry(1).id, nul.id, entry(3).id], [entry(1).id, entry(3).id]]);
    expect(aside()).toEqual([{ configId: LAYOUT, id: nul.id, reason: "refused" }]);
    expect(useActionLogStore.getState().sentCount).toBe(3);
  });

  it("sends a several-entry request that names nothing one entry at a time, and sets aside only the one refused alone", async () => {
    open(LAYOUT, [entry(1), entry(2), entry(3)]);
    const recorded: string[] = [];
    const post = vi.fn<ActionLogPost>((_configId, batch) => {
      if (batch.actions.some((action) => action.id === entry(2).id)) {
        return Promise.reject(new ApiError(400, "Invalid action batch", "VALIDATION_ERROR", undefined, { error: "Invalid action batch", code: "VALIDATION_ERROR", limits: LIMITS }));
      }
      recorded.push(...batch.actions.map((action) => action.id));
      return Promise.resolve({ accepted: batch.actions.length, duplicates: 0, limits: LIMITS });
    });

    await flushActionLog({ revision: 1, post });

    expect(requests(post)).toEqual([[entry(1).id, entry(2).id, entry(3).id], [entry(1).id], [entry(2).id], [entry(3).id]]);
    expect(recorded).toEqual([entry(1).id, entry(3).id]);
    expect(aside()).toEqual([{ configId: LAYOUT, id: entry(2).id, reason: "refused" }]);
    expect(useActionLogStore.getState().sentCount).toBe(3);
  });

  it("treats a 413 for several entries the same way, and sets aside an entry refused alone as too large", async () => {
    open(LAYOUT, [entry(1), entry(2)]);
    const post = vi.fn<ActionLogPost>((_configId, batch) => {
      if (batch.actions.some((action) => action.id === entry(2).id)) {
        return Promise.reject(new ApiError(413, "Request body is too large", "PAYLOAD_TOO_LARGE", undefined, { error: "Request body is too large", code: "PAYLOAD_TOO_LARGE", limits: LIMITS }));
      }
      return Promise.resolve({ accepted: batch.actions.length, duplicates: 0, limits: LIMITS });
    });

    await flushActionLog({ revision: 1, post });

    expect(requests(post)).toEqual([[entry(1).id, entry(2).id], [entry(1).id], [entry(2).id]]);
    expect(aside()).toEqual([{ configId: LAYOUT, id: entry(2).id, reason: "too-large" }]);
  });

  it.each([
    { label: "a network failure", status: 0 },
    { label: "an ended session", status: 401 },
    { label: "a lost access", status: 403 },
    { label: "a deleted layout", status: 404 },
    { label: "a timeout", status: 408 },
    { label: "the rate limit", status: 429 },
    { label: "a server failure", status: 500 },
    { label: "a gateway failure", status: 503 },
  ])("waits after $label, sets nothing aside, and sends the same entries at the next save", async ({ status }) => {
    open(LAYOUT, [entry(1), entry(2)]);
    const failing = vi.fn<ActionLogPost>(() => Promise.reject(new ApiError(status, "No", "NOPE", undefined, { error: "No", code: "NOPE", limits: LIMITS })));
    await flushActionLog({ revision: 1, post: failing });
    expect(aside()).toEqual([]);
    expect(useActionLogStore.getState().sentCount).toBe(0);

    const recorded: string[] = [];
    await flushActionLog({ revision: 2, post: newApi(recorded) });
    expect(recorded).toEqual([entry(1).id, entry(2).id]);
  });

  it("waits on a refusal that names the request rather than an entry, and sends the same entries at the next save", async () => {
    // A revision that is no number reaches the API as null: the refusal names
    // "revision", and sending the entries one by one would refuse every one.
    open(LAYOUT, [entry(1), entry(2)]);
    const recorded: string[] = [];
    const post = newApi(recorded);
    await flushActionLog({ revision: Number.NaN, post });
    expect(requests(post)).toEqual([[entry(1).id, entry(2).id]]);
    expect(aside()).toEqual([]);
    expect(useActionLogStore.getState().sentCount).toBe(0);

    await flushActionLog({ revision: 2, post });
    expect(recorded).toEqual([entry(1).id, entry(2).id]);
    expect(useActionLogStore.getState().sentCount).toBe(2);
  });

  it("waits on a refusal from an API that states no limits (an older API), even one that names the entry", async () => {
    // Over the old cap of 64 KiB counted in UTF-16 units, far under the new one.
    const large = entry(2, { pieces: "é".repeat(70_000) });
    open(LAYOUT, [entry(1), large]);
    const recorded: string[] = [];
    const old = oldApi(recorded);
    await flushActionLog({ revision: 1, post: old });
    await flushActionLog({ revision: 2, post: old });
    expect(requests(old)).toEqual([[entry(1).id, large.id], [entry(1).id, large.id]]);
    expect(aside()).toEqual([]);
    expect(recorded).toEqual([]);
    expect(useActionLogStore.getState().sentCount).toBe(0);

    // The new API is live: the same entries land at the next save.
    await flushActionLog({ revision: 3, post: newApi(recorded) });
    expect(recorded).toEqual([entry(1).id, large.id]);
    expect(useActionLogStore.getState().sentCount).toBe(2);
  });
});

describe("the sender's own bound is the one the server states", () => {
  /** An entry whose lone request body, at `revision`, is exactly `bytes`. */
  function loneOfBytes(n: number, bytes: number, revision: number): Action {
    const envelope = utf8ByteLength(JSON.stringify({ batchId: "00000000-0000-4000-8000-000000000000", revision, actions: [] }));
    const base = utf8ByteLength(JSON.stringify(entry(n, "")));
    const room = bytes - envelope - base;
    const emoji = Math.floor(room / 4);
    return entry(n, "\u{1F95C}".repeat(emoji) + "a".repeat(room - emoji * 4));
  }

  it("sends an entry whose lone request is exactly the stated limit, and sets aside one byte over without sending it", async () => {
    const small: ActionLogLimits = { actionBytes: 4000, requestBytes: 4096, batchActions: 500 };
    const recorded: string[] = [];
    const post = vi.fn<ActionLogPost>((_configId, batch) => {
      recorded.push(...batch.actions.map((action) => action.id));
      return Promise.resolve({ accepted: batch.actions.length, duplicates: 0, limits: small });
    });
    open(LAYOUT, [entry(1)]);
    await flushActionLog({ revision: 7, post });

    const atLimit = loneOfBytes(2, 4096, 7);
    const overLimit = loneOfBytes(3, 4097, 7);
    useActionLogStore.getState().append(atLimit);
    useActionLogStore.getState().append(overLimit);
    await flushActionLog({ revision: 7, post });

    expect(utf8ByteLength(bodyOf({ batchId: "00000000-0000-4000-8000-000000000000", revision: 7, actions: [atLimit] }))).toBe(4096);
    expect(recorded).toEqual([entry(1).id, atLimit.id]);
    expect(requests(post).flat()).not.toContain(overLimit.id);
    expect(aside()).toEqual([{ configId: LAYOUT, id: overLimit.id, reason: "too-large" }]);
  });

  it("sends such an entry while no limit is stated, and leaves the decision to the answer", async () => {
    const recorded: string[] = [];
    const big = entry(1, { pieces: "x".repeat(ACTION_LOG_MAX_REQUEST_BYTES) });
    open(LAYOUT, [big, entry(2)]);
    const post = newApi(recorded);
    await flushActionLog({ revision: 1, post });
    expect(requests(post)[0]).toEqual([big.id]);
    expect(aside()).toEqual([{ configId: LAYOUT, id: big.id, reason: "too-large" }]);
    expect(recorded).toEqual([entry(2).id]);
  });

  it("sends an entry exactly at the action cap alone and has it recorded: the schema takes nothing a request cannot carry", async () => {
    // At the cap by its own measure, the JSON as PostgreSQL stores it; the JSON that travels is smaller.
    const base = storedJsonBytes(entry(1, ""));
    const room = ACTION_MAX_BYTES - base;
    const atCap = entry(1, "\u{1F95C}".repeat(Math.floor(room / 4)) + "a".repeat(room % 4));
    expect(storedJsonBytes(atCap)).toBe(ACTION_MAX_BYTES);
    expect(utf8ByteLength(JSON.stringify(atCap))).toBeLessThan(ACTION_MAX_BYTES);
    open(LAYOUT, [entry(2), atCap]);
    const recorded: string[] = [];
    await flushActionLog({ revision: 1, post: newApi(recorded) });
    expect(recorded).toEqual([entry(2).id, atCap.id]);
    expect(aside()).toEqual([]);
  });
});

describe("faults no earlier case caught", () => {
  it("never puts the same id twice in one request", async () => {
    open(LAYOUT, [entry(1), entry(1), entry(2)]);
    const recorded: string[] = [];
    const post = newApi(recorded);
    await flushActionLog({ revision: 1, post });
    for (const ids of requests(post)) expect(new Set(ids).size).toBe(ids.length);
    expect(aside()).toEqual([]);
    expect(useActionLogStore.getState().sentCount).toBe(3);
  });

  it("sets aside an entry too deep to serialize, without throwing, and sends the rest", async () => {
    let deep: Action["payload"] = 0;
    for (let level = 0; level < 200_000; level += 1) deep = [deep];
    const abyss = entry(2, deep);
    open(LAYOUT, [entry(1), abyss, entry(3)]);
    const recorded: string[] = [];
    await flushActionLog({ revision: 1, post: newApi(recorded) });
    expect(recorded).toEqual([entry(1).id, entry(3).id]);
    expect(aside()).toEqual([{ configId: LAYOUT, id: abyss.id, reason: "unserializable" }]);
    expect(useActionLogStore.getState().sentCount).toBe(3);
  });

  it("packs by bytes, not characters: three-byte text that fits by characters is split", async () => {
    const wide = (n: number) => entry(n, "€".repeat(100_000));
    open(LAYOUT, [wide(1), wide(2), wide(3)]);
    const recorded: string[] = [];
    const post = newApi(recorded);
    await flushActionLog({ revision: 1, post });
    expect(requests(post)).toEqual([[wide(1).id], [wide(2).id], [wide(3).id]]);
    for (const [, batch] of vi.mocked(post).mock.calls) {
      if (batch.actions.length > 1) expect(utf8ByteLength(bodyOf(batch))).toBeLessThanOrEqual(ACTION_LOG_PACK_BYTES);
    }
  });

  it("leaves the earlier entries unsent and sets nothing aside when their request fails before an entry it would set aside", async () => {
    const small: ActionLogLimits = { actionBytes: 4000, requestBytes: 4096, batchActions: 500 };
    const learn = vi.fn<ActionLogPost>(() => Promise.resolve({ accepted: 1, duplicates: 0, limits: small }));
    open(LAYOUT, [entry(1)]);
    await flushActionLog({ revision: 1, post: learn });

    const tooLarge = entry(3, "x".repeat(5000));
    useActionLogStore.getState().append(entry(2));
    useActionLogStore.getState().append(tooLarge);
    const down = vi.fn<ActionLogPost>(() => Promise.reject(new ApiError(0, "Network error", "NETWORK_ERROR")));
    await flushActionLog({ revision: 1, post: down });

    expect(requests(down)).toEqual([[entry(2).id]]);
    expect(aside()).toEqual([]);
    expect(useActionLogStore.getState().sentCount).toBe(1);
  });
});

describe("one upload of a larger tail at a time per layout", () => {
  function deferredPost(): { readonly post: ActionLogPost; readonly inFlight: () => number; readonly settle: (outcome: "ok" | "fail") => void } {
    let open = 0;
    let most = 0;
    const waiting: ((outcome: "ok" | "fail") => void)[] = [];
    const post = vi.fn<ActionLogPost>((_configId, batch) => {
      open += 1;
      most = Math.max(most, open);
      return new Promise((resolve, reject) => {
        waiting.push((outcome) => {
          open -= 1;
          if (outcome === "ok") resolve({ accepted: batch.actions.length, duplicates: 0, limits: LIMITS });
          else reject(new ApiError(0, "Network error", "NETWORK_ERROR"));
        });
      });
    });
    return { post, inFlight: () => most, settle: (outcome) => { waiting.shift()?.(outcome); } };
  }

  it("starts no second upload for larger saves that arrive during one, then sends exactly one follow-up", async () => {
    const { post, inFlight, settle } = deferredPost();
    open(LAYOUT, [large(1)]);
    const first = flushActionLog({ revision: 1, post });
    useActionLogStore.getState().append(entry(2));
    void flushActionLog({ revision: 2, post });
    useActionLogStore.getState().append(entry(3));
    void flushActionLog({ revision: 3, post });
    expect(requests(post)).toEqual([[large(1).id]]);

    settle("ok");
    await vi.waitFor(() => { expect(requests(post)).toHaveLength(2); });
    expect(requests(post)[1]).toEqual([entry(2).id, entry(3).id]);
    expect(vi.mocked(post).mock.calls[1]?.[1].revision).toBe(3);
    settle("ok");
    await first;
    expect(inFlight()).toBe(1);
    expect(requests(post)).toHaveLength(2);
    expect(useActionLogStore.getState().sentCount).toBe(3);
  });

  it("gives the save it absorbed one attempt when an upload fails, then releases the guard: the next save uploads at once", async () => {
    const { post, settle } = deferredPost();
    open(LAYOUT, [large(1)]);
    const failed = flushActionLog({ revision: 1, post });
    void flushActionLog({ revision: 2, post });
    settle("fail");
    await vi.waitFor(() => { expect(requests(post)).toHaveLength(2); });
    expect(vi.mocked(post).mock.calls[1]?.[1].revision).toBe(2);
    settle("fail");
    await failed;
    expect(requests(post)).toHaveLength(2);

    const next = flushActionLog({ revision: 3, post });
    expect(requests(post)).toHaveLength(3);
    settle("ok");
    await next;
    expect(useActionLogStore.getState().sentCount).toBe(1);
  });

  it("lets another layout upload while one is in flight, still sends the old layout's tail, and keeps each acknowledgement to its own log", async () => {
    const { post, settle } = deferredPost();
    open(LAYOUT, [entry(1), entry(2, { pieces: "a".repeat(300_000) })]);
    const old = flushActionLog({ revision: 1, post });
    open(OTHER_LAYOUT, [entry(10)]);
    const fresh = flushActionLog({ revision: 1, post });
    expect(vi.mocked(post).mock.calls.map(([configId]) => configId)).toEqual([LAYOUT, OTHER_LAYOUT]);

    settle("ok");
    await vi.waitFor(() => { expect(requests(post)).toHaveLength(3); });
    expect(vi.mocked(post).mock.calls[2]?.[0]).toBe(LAYOUT);
    settle("ok");
    settle("ok");
    await Promise.all([old, fresh]);
    expect(useActionLogStore.getState().configId).toBe(OTHER_LAYOUT);
    expect(useActionLogStore.getState().sentCount).toBe(1);
  });

  it("packs requests to about 256 kB and never splits an action", async () => {
    const piece = (n: number, kb: number) => entry(n, { pieces: "a".repeat(kb * 1000) });
    open(LAYOUT, [piece(1, 100), piece(2, 100), piece(3, 100), piece(4, 400), piece(5, 10)]);
    const recorded: string[] = [];
    const post = newApi(recorded);
    await flushActionLog({ revision: 1, post });
    expect(requests(post)).toEqual([[piece(1, 100).id, piece(2, 100).id], [piece(3, 100).id], [piece(4, 400).id], [piece(5, 10).id]]);
    expect(recorded).toHaveLength(5);
  });
});

describe("an entry set aside is never silent", () => {
  it("writes one console warning per entry set aside, with its id, kind, reason and size, and nothing a person typed", async () => {
    const typed = "Nut allergy, table 5\u0000";
    const refused = entry(2, { notes: typed });
    open(LAYOUT, [entry(1), refused]);
    await flushActionLog({ revision: 1, post: newApi([]) });

    expect(warn).toHaveBeenCalledTimes(1);
    const line = warn.mock.calls[0]?.map((part: unknown) => (typeof part === "string" ? part : JSON.stringify(part))).join(" ") ?? "";
    expect(line).toContain(refused.id);
    expect(line).toContain("object.place");
    expect(line).toContain("refused");
    expect(line).toContain(String(utf8ByteLength(JSON.stringify(refused))));
    expect(line).not.toContain("Nut allergy");
  });

  it("keeps every layout's set-asides for the session, those found after another layout opened included", async () => {
    const first = entry(2, { notes: "\u0000" });
    open(LAYOUT, [entry(1), first]);
    await flushActionLog({ revision: 1, post: newApi([]) });

    let release: (() => void) | undefined;
    const later = entry(4, { notes: "\u0000" });
    useActionLogStore.getState().append(entry(3));
    useActionLogStore.getState().append(later);
    const recorded: string[] = [];
    const api = newApi(recorded);
    const slow = vi.fn<ActionLogPost>((configId, batch) => new Promise((resolve, reject) => {
      release = () => { api(configId, batch).then(resolve, reject); };
    }));
    const flushing = flushActionLog({ revision: 2, post: slow });
    open(OTHER_LAYOUT, [entry(10)]);
    release?.();
    await vi.waitFor(() => { expect(vi.mocked(slow).mock.calls.length).toBeGreaterThan(1); });
    release?.();
    await flushing;

    expect(aside()).toEqual([
      { configId: LAYOUT, id: first.id, reason: "refused" },
      { configId: LAYOUT, id: later.id, reason: "refused" },
    ]);
    expect(recorded).toEqual([entry(3).id]);
  });
});

describe("a save during a larger upload: what it found is kept and gets one attempt after it, whatever became of it", () => {
  /** Uploads that wait for the test to answer them, in order. */
  function heldUploads(): { readonly post: ActionLogPost; readonly answer: () => void } {
    const waiting: (() => void)[] = [];
    const post = vi.fn<ActionLogPost>((_configId, batch) => new Promise((resolve) => {
      waiting.push(() => { resolve({ accepted: batch.actions.length, duplicates: 0, limits: LIMITS }); });
    }));
    return { post, answer: () => { waiting.shift()?.(); } };
  }

  it("keeps what a save absorbed during an upload, and sends it after another layout opens", async () => {
    const { post, answer } = heldUploads();
    open(LAYOUT, [large(1)]);
    const flushing = flushActionLog({ revision: 1, post });
    useActionLogStore.getState().append(entry(2));
    useActionLogStore.getState().append(entry(3));
    void flushActionLog({ revision: 2, post });
    open(OTHER_LAYOUT, []);

    answer();
    await vi.waitFor(() => { expect(requests(post)).toHaveLength(2); });
    expect(vi.mocked(post).mock.calls[1]?.[0]).toBe(LAYOUT);
    expect(requests(post)[1]).toEqual([entry(2).id, entry(3).id]);
    answer();
    await flushing;
    expect(useActionLogStore.getState().configId).toBe(OTHER_LAYOUT);
    expect(useActionLogStore.getState().sentCount).toBe(0);
  });

  it("keeps what a save absorbed even when the log store was reset before another layout opened", async () => {
    const { post, answer } = heldUploads();
    open(LAYOUT, [large(1)]);
    const flushing = flushActionLog({ revision: 1, post });
    useActionLogStore.getState().append(entry(2));
    void flushActionLog({ revision: 2, post });
    // A reset counts the store's logs from nothing again, so the next log can
    // carry the count the kept copy was taken under.
    useActionLogStore.getState().reset();
    open(OTHER_LAYOUT, []);

    answer();
    await vi.waitFor(() => { expect(requests(post)).toHaveLength(2); });
    expect(vi.mocked(post).mock.calls[1]?.[0]).toBe(LAYOUT);
    expect(requests(post)[1]).toEqual([entry(2).id]);
    answer();
    await flushing;
  });

  it("gives what a save handed over one attempt of its own when the upload in flight fails after another layout opened", async () => {
    open(LAYOUT, [large(1)]);
    const recorded: string[] = [];
    const api = newApi(recorded);
    let failFirst: (() => void) | undefined;
    let calls = 0;
    const post = vi.fn<ActionLogPost>((configId, batch) => {
      calls += 1;
      return calls === 1
        ? new Promise((_resolve, reject) => { failFirst = () => { reject(new ApiError(0, "Network error", "NETWORK_ERROR")); }; })
        : api(configId, batch);
    });
    const flushing = flushActionLog({ revision: 1, post });
    useActionLogStore.getState().append(entry(2));
    useActionLogStore.getState().append(entry(3));
    void flushActionLog({ revision: 2, post });
    open(OTHER_LAYOUT, []);

    failFirst?.();
    await flushing;
    expect(vi.mocked(post).mock.calls.map(([configId]) => configId)).toEqual([LAYOUT, LAYOUT, LAYOUT]);
    expect(requests(post)).toEqual([[entry(1).id], [entry(1).id], [entry(2).id, entry(3).id]]);
    expect(recorded).toEqual([entry(1).id, entry(2).id, entry(3).id]);
  });

  it("gives it that attempt when the upload in flight never answers and the 60 seconds pass after another layout opened", async () => {
    vi.useFakeTimers();
    try {
      open(LAYOUT, [large(1)]);
      const recorded: string[] = [];
      const api = newApi(recorded);
      let calls = 0;
      const post = vi.fn<ActionLogPost>((configId, batch) => {
        calls += 1;
        return calls === 1 ? new Promise(() => undefined) : api(configId, batch);
      });
      void flushActionLog({ revision: 1, post });
      useActionLogStore.getState().append(entry(2));
      useActionLogStore.getState().append(entry(3));
      void flushActionLog({ revision: 2, post });
      open(OTHER_LAYOUT, []);

      await vi.advanceTimersByTimeAsync(ACTION_LOG_UPLOAD_TIMEOUT_MS);
      await vi.waitFor(() => { expect(recorded).toEqual([entry(1).id, entry(2).id, entry(3).id]); });
      expect(vi.mocked(post).mock.calls.map(([configId]) => configId)).toEqual([LAYOUT, LAYOUT, LAYOUT]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("makes that attempt once when another layout has opened: when every request fails, exactly two are sent", async () => {
    open(LAYOUT, [large(1)]);
    let failFirst: (() => void) | undefined;
    let calls = 0;
    const post = vi.fn<ActionLogPost>(() => {
      calls += 1;
      return calls === 1
        ? new Promise((_resolve, reject) => { failFirst = () => { reject(new ApiError(0, "Network error", "NETWORK_ERROR")); }; })
        : Promise.reject(new ApiError(0, "Network error", "NETWORK_ERROR"));
    });
    const flushing = flushActionLog({ revision: 1, post });
    useActionLogStore.getState().append(entry(2));
    void flushActionLog({ revision: 2, post });
    open(OTHER_LAYOUT, []);

    failFirst?.();
    await flushing;
    expect(post).toHaveBeenCalledTimes(2);
  });

  it("sends what a save kept from a layout's first log after that layout was reopened as a new log", async () => {
    const { post, answer } = heldUploads();
    open(LAYOUT, [large(1)]);
    const flushing = flushActionLog({ revision: 1, post });
    useActionLogStore.getState().append(entry(2));
    useActionLogStore.getState().append(entry(3));
    void flushActionLog({ revision: 2, post });
    open(OTHER_LAYOUT, [entry(10)]);
    open(LAYOUT, [entry(4)]);
    void flushActionLog({ revision: 3, post });

    answer();
    await vi.waitFor(() => { expect(requests(post)).toHaveLength(2); });
    expect(vi.mocked(post).mock.calls[1]?.[0]).toBe(LAYOUT);
    expect(requests(post)[1]).toEqual([entry(2).id, entry(3).id, entry(4).id]);
    answer();
    await flushing;
  });

  it("gives a request of its own to what a save kept from a layout's first log even when the same layout is open again and the upload fails", async () => {
    // One kept copy comes from a log no longer open, the other from the log
    // open now: both go, the earlier log's first.
    open(LAYOUT, [large(1)]);
    const recorded: string[] = [];
    const api = newApi(recorded);
    let failFirst: (() => void) | undefined;
    let calls = 0;
    const post = vi.fn<ActionLogPost>((configId, batch) => {
      calls += 1;
      return calls === 1
        ? new Promise((_resolve, reject) => { failFirst = () => { reject(new ApiError(0, "Network error", "NETWORK_ERROR")); }; })
        : api(configId, batch);
    });
    const flushing = flushActionLog({ revision: 1, post });
    useActionLogStore.getState().append(entry(2));
    useActionLogStore.getState().append(entry(3));
    void flushActionLog({ revision: 2, post });
    open(OTHER_LAYOUT, []);
    open(LAYOUT, [entry(4)]);
    void flushActionLog({ revision: 3, post });

    failFirst?.();
    await flushing;
    expect(requests(post)).toEqual([[entry(1).id], [entry(1).id], [entry(2).id, entry(3).id, entry(4).id]]);
    expect(recorded).toEqual([entry(1).id, entry(2).id, entry(3).id, entry(4).id]);
  });

  it("sends what the latest of two saves during one upload found, after another layout opened", async () => {
    const { post, answer } = heldUploads();
    open(LAYOUT, [large(1)]);
    const flushing = flushActionLog({ revision: 1, post });
    useActionLogStore.getState().append(entry(2));
    void flushActionLog({ revision: 2, post });
    useActionLogStore.getState().append(entry(3));
    void flushActionLog({ revision: 3, post });
    open(OTHER_LAYOUT, []);

    answer();
    await vi.waitFor(() => { expect(requests(post)).toHaveLength(2); });
    expect(requests(post)[1]).toEqual([entry(2).id, entry(3).id]);
    answer();
    await flushing;
  });

  it("keeps what a save absorbed when the log store was reset and the same layout reopened", async () => {
    const { post, answer } = heldUploads();
    open(LAYOUT, [large(1)]);
    const flushing = flushActionLog({ revision: 1, post });
    useActionLogStore.getState().append(entry(2));
    void flushActionLog({ revision: 2, post });
    useActionLogStore.getState().reset();
    open(LAYOUT, []);

    answer();
    await vi.waitFor(() => { expect(requests(post)).toHaveLength(2); });
    expect(requests(post)[1]).toEqual([entry(2).id]);
    answer();
    await flushing;
  });

  it("leaves no timer of an upload behind: none after an answer or a refusal, and after a failure only the next try's", async () => {
    vi.useFakeTimers();
    try {
      open(LAYOUT, [entry(1)]);
      await flushActionLog({ revision: 1, post: newApi([]) });
      expect(vi.getTimerCount()).toBe(0);
      useActionLogStore.getState().append(entry(2));
      await flushActionLog({ revision: 2, post: vi.fn<ActionLogPost>(() => Promise.reject(new ApiError(503, "Unavailable", "UNAVAILABLE"))) });
      expect(vi.getTimerCount()).toBe(1);
      // This save takes the waiting try's place. Its request keeps two timers,
      // its wait and the time its bytes count as going up; then its wait runs
      // out (25 seconds and a fraction for a request this small).
      void flushActionLog({ revision: 3, post: vi.fn<ActionLogPost>(() => new Promise(() => undefined)) });
      expect(vi.getTimerCount()).toBe(2);
      await vi.advanceTimersByTimeAsync(26_000);
      expect(vi.getTimerCount()).toBe(1);
      await flushActionLog({ revision: 4, post: vi.fn<ActionLogPost>(() => { throw new Error("thrown at once"); }) });
      expect(vi.getTimerCount()).toBe(1);
      await flushActionLog({ revision: 5, post: vi.fn<ActionLogPost>(() => Promise.reject(new ApiError(403, "No", "FORBIDDEN"))) });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("bounds a large upload at 60 seconds, the API's own limit for receiving a body, aborts it, and treats it as a network failure: the next save sends the same entries", async () => {
    expect(ACTION_LOG_UPLOAD_TIMEOUT_MS).toBe(60_000);
    vi.useFakeTimers();
    try {
      open(LAYOUT, [large(1), entry(2)]);
      const never = vi.fn<ActionLogPost>(() => new Promise(() => undefined));
      void flushActionLog({ revision: 1, post: never });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(never.mock.calls[0]?.[2]?.aborted).toBe(true);
      expect(aside()).toEqual([]);

      const recorded: string[] = [];
      void flushActionLog({ revision: 2, post: newApi(recorded) });
      await vi.waitFor(() => {
        expect(recorded).toEqual([entry(1).id, entry(2).id]);
        expect(useActionLogStore.getState().sentCount).toBe(2);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it("repeats an upload that timed out after it landed, and the server's answer for ids it holds settles it", async () => {
    vi.useFakeTimers();
    try {
      // The server keeps ids, as ON CONFLICT (id) DO NOTHING does: a repeat is a duplicate.
      const held = new Set<string>();
      const server = vi.fn<ActionLogPost>((_configId, batch) => {
        const fresh = batch.actions.filter((action) => !held.has(action.id));
        for (const action of batch.actions) held.add(action.id);
        return Promise.resolve({ accepted: fresh.length, duplicates: batch.actions.length - fresh.length, limits: LIMITS });
      });
      const landedThenSilent = vi.fn<ActionLogPost>((configId, batch) => {
        void server(configId, batch);
        return new Promise(() => undefined);
      });
      open(LAYOUT, [entry(1), entry(2)]);
      void flushActionLog({ revision: 1, post: landedThenSilent });
      // Past its wait: 25 seconds and a fraction for a request this small.
      await vi.advanceTimersByTimeAsync(26_000);

      void flushActionLog({ revision: 2, post: server });
      await vi.waitFor(() => { expect(useActionLogStore.getState().sentCount).toBe(2); });
      await expect(server.mock.results[1]?.value).resolves.toEqual({ accepted: 0, duplicates: 2, limits: LIMITS });
      expect([...held]).toEqual([entry(1).id, entry(2).id]);
      expect(aside()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops sending one at a time at the first failure, and leaves the rest unsent", async () => {
    open(LAYOUT, [entry(1), entry(2), entry(3)]);
    const post = vi.fn<ActionLogPost>((_configId, batch) => {
      if (batch.actions.length > 1) {
        return Promise.reject(new ApiError(400, "Invalid action batch", "VALIDATION_ERROR", undefined, { limits: LIMITS }));
      }
      if (batch.actions[0]?.id === entry(2).id) return Promise.reject(new ApiError(503, "Unavailable", "UNAVAILABLE", undefined, {}));
      return Promise.resolve({ accepted: 1, duplicates: 0, limits: LIMITS });
    });
    await flushActionLog({ revision: 1, post });
    expect(requests(post)).toEqual([[entry(1).id, entry(2).id, entry(3).id], [entry(1).id], [entry(2).id]]);
    expect(aside()).toEqual([]);
    expect(useActionLogStore.getState().sentCount).toBe(1);
  });

  it("leaves an entry it set aside out of the next request when the rest failed once", async () => {
    const nul = entry(2, { notes: "\u0000" });
    open(LAYOUT, [entry(1), nul, entry(3)]);
    const api = newApi([]);
    let calls = 0;
    const flaky = vi.fn<ActionLogPost>((configId, batch) => {
      calls += 1;
      return calls === 2 ? Promise.reject(new ApiError(503, "Unavailable", "UNAVAILABLE", undefined, {})) : api(configId, batch);
    });
    await flushActionLog({ revision: 1, post: flaky });
    expect(requests(flaky)).toEqual([[entry(1).id, nul.id, entry(3).id], [entry(1).id, entry(3).id]]);
    const recorded: string[] = [];
    const next = newApi(recorded);
    await flushActionLog({ revision: 2, post: next });
    expect(requests(next)).toEqual([[entry(1).id, entry(3).id]]);
  });

  it.each([0.5, -1, 3])("waits on a refusal naming position %s, which is no entry of the request", async (position) => {
    open(LAYOUT, [entry(1), entry(2), entry(3)]);
    let refusals = 0;
    const post = vi.fn<ActionLogPost>(() => {
      refusals += 1;
      if (refusals > 5) return Promise.resolve({ accepted: 1, duplicates: 0, limits: LIMITS });
      const details = [{ code: "custom", message: "refused", path: ["actions", position] }];
      return Promise.reject(new ApiError(400, "Invalid action batch", "VALIDATION_ERROR", details, { details, limits: LIMITS }));
    });
    await flushActionLog({ revision: 1, post });
    expect(requests(post)).toHaveLength(1);
    expect(aside()).toEqual([]);
    expect(useActionLogStore.getState().sentCount).toBe(0);
  });

  it("never puts one id written in two letter cases into one request", async () => {
    const lower = { ...entry(1), id: "0000000a-0000-4000-8000-00000000000b" };
    const upper = { ...entry(1), id: lower.id.toUpperCase(), intent: "object.remove" };
    open(LAYOUT, [lower, upper]);
    const post = newApi([]);
    await flushActionLog({ revision: 1, post });
    expect(requests(post)).toEqual([[lower.id], [upper.id]]);
    expect(aside()).toEqual([]);
  });
});
