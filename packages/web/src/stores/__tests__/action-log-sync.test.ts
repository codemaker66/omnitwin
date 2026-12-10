import { describe, expect, it, beforeEach, vi } from "vitest";
import type { Action } from "@omnitwin/types";
import { ACTION_LOG_MAX_BATCH, ACTION_LOG_MAX_REQUEST_BYTES, ACTION_MAX_BYTES, ActionLogBatchSchema } from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { flushActionLog, resetActionLogSyncForTests, type ActionLogPost } from "../action-log-sync.js";
import {
  ACTION_LOG_FOLD_COUNT,
  MAX_ACTION_LOG_ENTRIES,
  useActionLogStore,
} from "../action-log-store.js";

// G4 Slice 3: the flusher ships the log's unsent tail to the API on the
// existing save/config boundaries (never per-frame). Contract: idempotent
// batches (fresh batchId per chunk; the server dedups by action id),
// cursor advances only on confirmed success, failures are swallowed —
// the audit channel must never break the save it rides beside.

function testAction(n: number): Action {
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    actor: { kind: "operator" },
    intent: "object.place",
    payload: { n },
    inverse: { n },
    provenance: { surface: "planner" },
    ts: "2026-07-18T10:00:00.000Z",
  };
}

function seedLog(count: number, sent = 0): void {
  useActionLogStore.getState().reset();
  useActionLogStore.getState().beginLog("cfg-sync-test");
  for (let i = 0; i < count; i += 1) useActionLogStore.getState().append(testAction(i));
  useActionLogStore.getState().markSent(sent);
}

/** What the action-log route states about itself in its answers. */
const LIMITS = { actionBytes: ACTION_MAX_BYTES, requestBytes: ACTION_LOG_MAX_REQUEST_BYTES, batchActions: ACTION_LOG_MAX_BATCH };

/** The API as the browser meets it: a body over its request limit is
 *  refused whole (413), a batch its schema refuses gets 400 naming the
 *  entries, an accepted batch is recorded, and every answer states its limits. */
function apiLikePost(recorded: string[]): ActionLogPost {
  return vi.fn<ActionLogPost>((_configId, batch) => {
    const body = JSON.stringify(batch);
    if (new TextEncoder().encode(body).length > LIMITS.requestBytes) {
      return Promise.reject(new ApiError(413, "Request body is too large", "PAYLOAD_TOO_LARGE", undefined, { limits: LIMITS }));
    }
    const parsed = ActionLogBatchSchema.safeParse(JSON.parse(body));
    if (!parsed.success) {
      const details = parsed.error.issues.slice(0, 5);
      return Promise.reject(new ApiError(400, "Invalid action batch", "VALIDATION_ERROR", details, { details, limits: LIMITS }));
    }
    recorded.push(...parsed.data.actions.map((action) => action.id));
    return Promise.resolve({ accepted: parsed.data.actions.length, duplicates: 0, limits: LIMITS });
  });
}

/** The action ids of every request a post was given, refused or not. */
function posted(post: ActionLogPost): readonly (readonly string[])[] {
  return vi.mocked(post).mock.calls.map(([, batch]) => batch.actions.map((action) => action.id));
}

beforeEach(() => {
  resetActionLogSyncForTests();
  useActionLogStore.getState().reset();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("action-log store sent cursor", () => {
  it("markSent is monotone and config boundaries zero it", () => {
    seedLog(3);
    useActionLogStore.getState().markSent(2);
    expect(useActionLogStore.getState().sentCount).toBe(2);
    useActionLogStore.getState().markSent(1); // stale ack must not regress
    expect(useActionLogStore.getState().sentCount).toBe(2);
    useActionLogStore.getState().beginLog("cfg-other");
    expect(useActionLogStore.getState().sentCount).toBe(0);
  });

  it("keeps an entry set aside once, never moves the cursor over an earlier unsent entry, and keeps the list across layouts", () => {
    seedLog(3);
    const entry = testAction(1);
    useActionLogStore.getState().setAsideAction("cfg-sync-test", entry, "refused", 120);
    useActionLogStore.getState().setAsideAction("cfg-sync-test", entry, "refused", 120);
    expect(useActionLogStore.getState().setAside).toEqual([{ configId: "cfg-sync-test", action: entry, reason: "refused", bytes: 120 }]);
    // Entry 0 is still unsent, so the cursor stays before it.
    expect(useActionLogStore.getState().sentCount).toBe(0);
    // Once entry 0 is recorded the cursor passes it and the set-aside entry.
    useActionLogStore.getState().markSentThrough(testAction(0).id);
    expect(useActionLogStore.getState().sentCount).toBe(2);
    useActionLogStore.getState().beginLog("cfg-other");
    expect(useActionLogStore.getState().setAside).toHaveLength(1);
  });
});

describe("overflow folding and the sent cursor", () => {
  it("folding shifts a cursor beyond the folded span; a cursor inside it drops to 0", () => {
    // Fill to the cap, then one more append folds the oldest FOLD_COUNT
    // entries into a single summary — every index the cursor points
    // through shifts. Beyond the span: shift by the collapse. Inside it:
    // the summary now absorbs unsent material, so the cursor must drop to
    // 0 and ship the summary too — otherwise unsent actions silently
    // vanish from persistence.
    seedLog(MAX_ACTION_LOG_ENTRIES, ACTION_LOG_FOLD_COUNT + 501);
    useActionLogStore.getState().append(testAction(999_991));
    const afterBeyond = useActionLogStore.getState();
    const collapsed = MAX_ACTION_LOG_ENTRIES + 1 - afterBeyond.entries.length;
    expect(collapsed).toBeGreaterThan(0);
    expect(afterBeyond.sentCount).toBe(ACTION_LOG_FOLD_COUNT + 501 - collapsed);

    seedLog(MAX_ACTION_LOG_ENTRIES, 400); // cursor inside the span to be folded
    useActionLogStore.getState().append(testAction(999_992));
    expect(useActionLogStore.getState().sentCount).toBe(0);
  });
});

describe("flushActionLog", () => {
  it("posts the unsent tail with the revision and a fresh batch id, then advances the cursor", async () => {
    seedLog(3, 1);
    const post: ActionLogPost = vi.fn(() => Promise.resolve({ accepted: 2, duplicates: 0 }));

    await flushActionLog({ revision: 7, post });

    expect(post).toHaveBeenCalledTimes(1);
    const [configId, batch] = (post as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      { batchId: string; revision: number; actions: readonly Action[] },
    ];
    expect(configId).toBe("cfg-sync-test");
    expect(batch.revision).toBe(7);
    expect(batch.actions.map((a) => (a.payload as { n: number }).n)).toEqual([1, 2]);
    expect(batch.batchId).toMatch(/^[0-9a-f-]{36}$/);
    expect(useActionLogStore.getState().sentCount).toBe(3);
  });

  it("chunks past the batch cap in order and advances per confirmed chunk", async () => {
    seedLog(ACTION_LOG_MAX_BATCH + 3);
    const batchIds: string[] = [];
    const sizes: number[] = [];
    const post: ActionLogPost = vi.fn((_configId, batch) => {
      batchIds.push(batch.batchId);
      sizes.push(batch.actions.length);
      return Promise.resolve({ accepted: batch.actions.length, duplicates: 0 });
    });

    await flushActionLog({ revision: 1, post });

    expect(sizes).toEqual([ACTION_LOG_MAX_BATCH, 3]);
    expect(new Set(batchIds).size).toBe(2); // fresh id per chunk
    expect(useActionLogStore.getState().sentCount).toBe(ACTION_LOG_MAX_BATCH + 3);
  });

  it("a failed chunk stops the flush, keeps the cursor at the last success, and never throws", async () => {
    seedLog(ACTION_LOG_MAX_BATCH + 3);
    let calls = 0;
    const post: ActionLogPost = vi.fn(() => {
      calls += 1;
      return calls === 1
        ? Promise.resolve({ accepted: ACTION_LOG_MAX_BATCH, duplicates: 0 })
        : Promise.reject(new Error("network down"));
    });

    await expect(flushActionLog({ revision: 1, post })).resolves.toBeUndefined();
    expect(useActionLogStore.getState().sentCount).toBe(ACTION_LOG_MAX_BATCH);
    // The unsent tail is retried on the next boundary — server-side action-id
    // dedup makes the overlap harmless.
  });

  it("a fold landing during an in-flight flush never strands the cursor past reality (reviewer CRITICAL)", async () => {
    // The stale-reference-frame race: a flush snapshots its chunk, the log
    // folds while the POST is in flight (append renumbers sentCount), and
    // an index-based ack would set the cursor PAST the shrunken entries
    // array — every later flush slices an empty tail forever. Acking by
    // action id keeps the store's own fold adjustment authoritative. (The
    // fold summary itself correctly stays local here: the cursor sat
    // beyond the folded span, so every folded constituent was already
    // persisted individually — the summary is compression, not new data.)
    seedLog(MAX_ACTION_LOG_ENTRIES - 1, MAX_ACTION_LOG_ENTRIES - 1); // healthy steady state
    useActionLogStore.getState().append(testAction(900_000)); // reaches the cap
    let release: (() => void) | undefined;
    const post = vi.fn<ActionLogPost>(
      () => new Promise<{ accepted: number; duplicates: number }>((resolve) => {
        release = () => { resolve({ accepted: 1, duplicates: 0 }); };
      }),
    );

    const flushing = flushActionLog({ revision: 1, post }); // one-action chunk in flight
    useActionLogStore.getState().append(testAction(900_001)); // crosses the cap → fold
    if (release === undefined) throw new Error("post never started");
    release();
    await flushing;

    const state = useActionLogStore.getState();
    expect(state.sentCount).toBeLessThanOrEqual(state.entries.length); // never stranded
    // The genuinely-unsent tail (the post-fold append) must still flush.
    const nextPost = vi.fn<ActionLogPost>(() => Promise.resolve({ accepted: 1, duplicates: 0 }));
    await flushActionLog({ revision: 1, post: nextPost });
    const flushed = nextPost.mock.calls.flatMap(([, batch]) => batch.actions);
    expect(flushed.map((a) => (a.payload as { n: number }).n)).toEqual([900_001]);
    const settled = useActionLogStore.getState();
    expect(settled.sentCount).toBe(settled.entries.length);
  });

  it("a fold that absorbs UNSENT entries ships the summary — audit data is never silently lost", async () => {
    // The data-loss half: with the cursor INSIDE the span being folded,
    // unsent actions get absorbed into the summary. The store drops the
    // cursor to 0 so the summary (the only remaining record of them)
    // ships on the next flush.
    seedLog(MAX_ACTION_LOG_ENTRIES, 400); // 4600 unsent, cursor inside the fold span
    useActionLogStore.getState().append(testAction(900_002)); // crosses the cap → fold
    expect(useActionLogStore.getState().sentCount).toBe(0);

    const post = vi.fn<ActionLogPost>((_configId, batch) =>
      Promise.resolve({ accepted: batch.actions.length, duplicates: 0 }));
    await flushActionLog({ revision: 1, post });
    const flushed = post.mock.calls.flatMap(([, batch]) => batch.actions);
    expect(flushed[0]?.intent).toBe("log.summarized");
    const settled = useActionLogStore.getState();
    expect(settled.sentCount).toBe(settled.entries.length);
  });

  it("an ack that resolves after a config switch never advances the new log's cursor", async () => {
    // Same race class as slice 2's save-continuation CRITICAL: the flush
    // snapshots config A's tail, the planner switches to B while the POST
    // is in flight, and the late ack must not markSent into B's log —
    // markSent is monotone, so a stale A-cursor would permanently skip B's
    // first unsent entries.
    seedLog(2);
    let release: (() => void) | undefined;
    const post = vi.fn<ActionLogPost>(
      () => new Promise<{ accepted: number; duplicates: number }>((resolve) => {
        release = () => { resolve({ accepted: 2, duplicates: 0 }); };
      }),
    );

    const flushing = flushActionLog({ revision: 1, post });
    useActionLogStore.getState().beginLog("cfg-after-switch");
    useActionLogStore.getState().append(testAction(50));
    if (release === undefined) throw new Error("post never started");
    release();
    await flushing;

    expect(useActionLogStore.getState().sentCount).toBe(0); // B's tail still unsent
  });

  it("still sends every chunk of the old layout's unsent log when another layout is opened mid-flush", async () => {
    // Opening another layout starts a fresh log (beginLog), so the flush's
    // own snapshot is the only copy of the old layout's unsent entries left:
    // stopping after the first chunk would lose the rest.
    const count = ACTION_LOG_MAX_BATCH * 2 + 200;
    seedLog(count);
    const sent: { readonly configId: string; readonly ids: readonly string[] }[] = [];
    let releaseFirst: (() => void) | undefined;
    const post = vi.fn<ActionLogPost>((configId, batch) => {
      sent.push({ configId, ids: batch.actions.map((action) => action.id) });
      const answer = { accepted: batch.actions.length, duplicates: 0 };
      if (sent.length > 1) return Promise.resolve(answer);
      return new Promise<{ accepted: number; duplicates: number }>((resolve) => { releaseFirst = () => { resolve(answer); }; });
    });

    const flushing = flushActionLog({ revision: 1, post });
    useActionLogStore.getState().beginLog("cfg-after-switch");
    useActionLogStore.getState().append(testAction(90_000));
    if (releaseFirst === undefined) throw new Error("post never started");
    releaseFirst();
    await flushing;

    expect(sent.map((batch) => batch.configId)).toEqual(["cfg-sync-test", "cfg-sync-test", "cfg-sync-test"]);
    expect(sent.flatMap((batch) => batch.ids)).toEqual(Array.from({ length: count }, (_, n) => testAction(n).id));
    // The new layout's log is its own: nothing of it was sent or marked sent.
    // These last two checks cannot fail, so they are no proof that the flush
    // skips a late acknowledgement once another layout is open. An
    // acknowledgement moves the cursor only to the entry with the same id in
    // the log open now, and the new log's one entry has an id the old log
    // never had, so its cursor stays at 0 with that check or without it.
    expect(useActionLogStore.getState().sentCount).toBe(0);
    expect(useActionLogStore.getState().entries).toHaveLength(1);
  });

  it("sets aside an entry the API's schema refuses, keeps it, and still records every entry behind it", async () => {
    seedLog(0);
    const refused: Action = { ...testAction(1), intent: "Object Place" };
    useActionLogStore.getState().append(testAction(0));
    useActionLogStore.getState().append(refused);
    useActionLogStore.getState().append(testAction(2));
    const recorded: string[] = [];
    const post = apiLikePost(recorded);

    // Two save boundaries: the refused entry is never sent again.
    await flushActionLog({ revision: 1, post });
    await flushActionLog({ revision: 2, post });

    expect(recorded).toEqual([testAction(0).id, testAction(2).id]);
    // Sent once, in the request the API refused naming it; never again.
    expect(posted(post).filter((ids) => ids.includes(refused.id))).toHaveLength(1);
    const state = useActionLogStore.getState();
    expect(state.sentCount).toBe(3);
    expect(state.setAside).toEqual([{ configId: "cfg-sync-test", action: refused, reason: "refused", bytes: new TextEncoder().encode(JSON.stringify(refused)).length }]);
    expect(state.entries).toContain(refused);
  });

  it("packs large entries into requests the API's body limit takes, in order", async () => {
    seedLog(0);
    // A dozen gestures of about 300 kB each, as a long afternoon of layouts makes.
    const big = Array.from({ length: 12 }, (_, n) => ({ ...testAction(n), payload: { pieces: "x".repeat(300_000), n } }));
    for (const action of big) useActionLogStore.getState().append(action);
    const recorded: string[] = [];
    const post = apiLikePost(recorded);

    await flushActionLog({ revision: 1, post });

    expect(recorded).toEqual(big.map((action) => action.id));
    expect(useActionLogStore.getState().sentCount).toBe(12);
    expect(useActionLogStore.getState().setAside).toEqual([]);
  });

  it("sets aside an entry too large to travel even alone, and records the rest", async () => {
    seedLog(0);
    const huge: Action = { ...testAction(1), payload: { strokes: "x".repeat(ACTION_LOG_MAX_REQUEST_BYTES) } };
    useActionLogStore.getState().append(testAction(0));
    useActionLogStore.getState().append(huge);
    useActionLogStore.getState().append(testAction(2));
    const recorded: string[] = [];
    const post = apiLikePost(recorded);

    await flushActionLog({ revision: 1, post });

    expect(recorded).toEqual([testAction(0).id, testAction(2).id]);
    expect(posted(post).flat()).not.toContain(huge.id);
    expect(useActionLogStore.getState().setAside.map((entry) => [entry.action.id, entry.reason])).toEqual([[huge.id, "too-large"]]);
    expect(useActionLogStore.getState().sentCount).toBe(3);
  });

  it("skips silently with no open log or nothing unsent", async () => {
    const post = vi.fn<ActionLogPost>(() => Promise.resolve({ accepted: 0, duplicates: 0 }));
    await flushActionLog({ revision: 1, post });
    seedLog(2, 2);
    await flushActionLog({ revision: 1, post });
    expect(post).not.toHaveBeenCalled();
  });
});
