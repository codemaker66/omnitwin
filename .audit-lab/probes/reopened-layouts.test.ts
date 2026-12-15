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

describe("whatever order saves, landings, failures and changes of layout come in", () => {
  function seeded(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let mixed = Math.imul(state ^ (state >>> 15), state | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
    };
  }

  interface Run { readonly mostTogether: number; readonly reopened: number; readonly landedLate: number; readonly outOfTurn: boolean }

  /** One seeded run over a network that delays, fails and loses. With `late`, a request given up may land all the same. */
  async function play(seed: number, options: { readonly switches: boolean; readonly late: boolean }): Promise<Run> {
    const next = seeded(seed);
    const kept = new Map<string, string[]>();
    let healthy = false, inTheAir = 0, mostTogether = 0, reopened = 0, landedLate = 0, made = 0;
    const keep = (configId: string, carried: readonly string[]): void => {
      const list = kept.get(configId) ?? [];
      for (const id of carried) if (!list.includes(id)) list.push(id);
      kept.set(configId, list);
    };
    const post: ActionLogPost = (configId, batch, signal) => new Promise((resolve, reject) => {
      inTheAir += 1;
      mostTogether = Math.max(mostTogether, inTheAir);
      const carried = batch.actions.map((action) => action.id);
      const fate = healthy ? 1 : next();
      const after = healthy ? 10 : 20 + Math.floor(next() * 6_000);
      let landed = false;
      const lands = (): void => { landed = true; keep(configId, carried); };
      signal?.addEventListener("abort", () => {
        inTheAir -= 1;
        if (options.late && !landed && next() < 0.5) setTimeout(() => { if (!landed) { landedLate += 1; lands(); } }, Math.floor(next() * 15_000));
      });
      if (fate < 0.1) return; // no answer, ever
      setTimeout(() => {
        if (signal?.aborted === true) return;
        if (fate < 0.3) { inTheAir -= 1; reject(answered(fate < 0.2 ? 503 : 0)); return; }
        lands();
        if (fate < 0.36) return; // landed, and no answer ever
        inTheAir -= 1;
        if (fate < 0.48) reject(answered(0)); // landed, and the answer was lost
        else resolve({ accepted: carried.length, duplicates: 0, limits: LIMITS });
      }, after);
    });
    resetActionLogSyncForTests();
    useActionLogStore.getState().reset();
    open(LAYOUT);
    let layout = LAYOUT;
    const record = (): void => { made += 1; append(next() < 0.12 ? large(made) : entry(made)); };
    const steps = 30 + Math.floor(next() * 30);
    for (let step = 0; step < steps; step += 1) {
      // With two requests in the air the planner leaves more often, and comes straight back: that is where the order is hardest to keep.
      const busy = options.switches && inTheAir >= 2;
      const roll = busy && next() < 0.4 ? 0.9 : next();
      if (roll < 0.5) record();
      else if (roll < 0.8) save(post, step);
      else if (roll < 0.95 && options.switches) {
        // The planner sends what is unsent as a layout closes, then opens the next.
        save(post, step);
        const other = layout === LAYOUT ? OTHER_LAYOUT : LAYOUT;
        open(other);
        if (next() < (busy ? 0.9 : 0.6)) {
          open(layout);
          record();
          save(post, step);
          reopened += 1;
        } else {
          if (kept.has(other)) reopened += 1;
          layout = other;
        }
      }
      await tick(Math.floor(next() * (next() < 0.5 ? 400 : 3_000)));
      const { entries, sentCount } = useActionLogStore.getState();
      const held = new Set(kept.get(layout) ?? []);
      expect(entries.slice(0, sentCount).filter((item) => !held.has(item.id)), `seed ${String(seed)}, step ${String(step)}`).toEqual([]);
    }
    healthy = true;
    save(post, steps);
    await tick(600_000);
    const { entries, sentCount } = useActionLogStore.getState();
    expect(sentCount, `seed ${String(seed)}`).toBe(entries.length);
    const outOfTurn = [...kept.values()].some((list) => list.some((id, index) => index > 0 && id < (list[index - 1] ?? "")));
    return { mostTogether, reopened, landedLate, outOfTurn };
  }

  async function playAll(options: { readonly switches: boolean; readonly late: boolean }): Promise<{ readonly broken: readonly number[]; readonly reopened: number; readonly landedLate: number; readonly mostTogether: number }> {
    const broken: number[] = [];
    let reopened = 0, landedLate = 0, mostTogether = 0;
    for (let seed = 1; seed <= 250; seed += 1) {
      const run = await play(seed, options);
      if (run.outOfTurn) broken.push(seed);
      reopened += run.reopened; landedLate += run.landedLate; mostTogether = Math.max(mostTogether, run.mostTogether);
    }
    return { broken, reopened, landedLate, mostTogether };
  }

  it("stores each layout's changes in the order they were made, layouts opened again included", async () => {
    const runs = await playAll({ switches: true, late: false });
    expect(runs.reopened).toBeGreaterThan(100);
    expect(runs.mostTogether).toBeGreaterThan(2);
    expect(runs.broken).toEqual([]);
  }, 240_000);

  it("keeps that order within one log even when a request that was given up lands after all", async () => {
    const runs = await playAll({ switches: false, late: true });
    expect(runs.landedLate).toBeGreaterThan(50);
    expect(runs.broken).toEqual([]);
  }, 240_000);

  it("counts how often a given-up request that lands after all breaks the order of a layout opened again", async () => {
    const runs = await playAll({ switches: true, late: true });
    // Not held: what the sender can do for a new log is wait until the earlier log's requests are answered or given up.
    console.info(`of 250 runs, ${String(runs.broken.length)} stored out of turn, with ${String(runs.landedLate)} late landings and ${String(runs.reopened)} layouts opened again`);
    expect(runs.landedLate).toBeGreaterThan(50);
  }, 240_000);
});
