import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync } from "node:fs";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Action } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { actionLogRoutes } from "../routes/action-log.js";
// The planner's own sender and store, as the browser runs them.
import { flushActionLog, resetActionLogSyncForTests, type ActionLogPost } from "../../../web/src/stores/action-log-sync.js";
import { useActionLogStore } from "../../../web/src/stores/action-log-store.js";

// ---------------------------------------------------------------------------
// The planner may have two requests with the same changes in the air at once,
// because whichever is stored first stores them in order and the other adds
// only what comes after. A stand-in can only repeat that claim. Here
// PostgreSQL answers it: two writes held in each other's way on purpose, and
// the planner's sender over the real route with a pool of connections.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.hostname !== "127.0.0.1" || parsed.port !== "55477" || parsed.pathname !== "/venviewer_platform_test") throw new Error("Only the disposable test database");
}
const OUTLINE = [{ x: -10, y: -5 }, { x: 10, y: -5 }, { x: 10, y: 5 }, { x: -10, y: 5 }];
const pause = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

function note(line: Record<string, unknown>): void {
  const out = process.env["LAB_OUT"];
  if (out === undefined) return;
  mkdirSync(`${out}/notes`, { recursive: true });
  appendFileSync(`${out}/notes/overlapping-requests.jsonl`, `${JSON.stringify(line)}\n`);
}

function change(n: number, bytes = 200): Action {
  return {
    id: randomUUID(), actor: { kind: "operator" }, intent: "object.place", payload: { n, note: "a".repeat(bytes) }, inverse: { n },
    provenance: { surface: "planner" }, ts: new Date().toISOString(),
  };
}

describe.skipIf(target === undefined)("requests that overlap, on PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  const application = `overlap_${randomUUID()}`;

  beforeAll(async () => {
    pool = new Pool({ connectionString: target, application_name: application, max: 12 });
    db = drizzle(pool, { schema });
    server = Fastify({ bodyLimit: 2_000_000 });
    await server.register(actionLogRoutes, { db, prefix: "/configurations/:configId/actions" });
    await server.ready();
  });
  afterAll(async () => { await server.close(); await pool.end(); });
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
  });

  async function plannersLayout(): Promise<{ readonly person: string; readonly configId: string }> {
    const venueId = randomUUID(), spaceId = randomUUID(), person = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY overlap", slug: `overlap-${venueId}`, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Grand Hall", slug: `room-${spaceId}`, widthM: "21", lengthM: "10.5", heightM: "7", floorPlanOutline: OUTLINE, sortOrder: 0 });
    await db.insert(schema.users).values({ id: person, email: `${person}@overlap.invalid`, name: "Fixture planner", role: "planner", venueId: null });
    const [config] = await db.insert(schema.configurations).values({ venueId, spaceId, userId: person, name: "TEST ONLY dinner", layoutStyle: "custom", isPublicPreview: false, visibility: "private" }).returning({ id: schema.configurations.id });
    if (config === undefined) throw new Error("no layout");
    return { person, configId: config.id };
  }

  function bearer(person: string): { authorization: string } {
    return { authorization: `Bearer ${JSON.stringify({ id: person, role: "planner", venueId: null, platformRole: "none", email: `${person}@overlap.invalid` })}` };
  }

  async function storedIds(configId: string): Promise<readonly string[]> {
    const rows = await db.execute(sql`SELECT id FROM action_log WHERE configuration_id = ${configId}::uuid ORDER BY action_log.ordinal`);
    return rows.rows.map((row) => String(row["id"]));
  }

  async function waitingForAnother(): Promise<number> {
    const rows = await pool.query<{ n: string }>("SELECT count(*) AS n FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [application]);
    return Number(rows.rows[0]?.n ?? 0);
  }

  it.each([
    { label: "is kept", keep: true, accepted: 2 },
    { label: "is undone", keep: false, accepted: 5 },
  ])("stores the later request's changes in the order they were made when the earlier one, met half way, $label", async ({ keep, accepted }) => {
    const { person, configId } = await plannersLayout();
    const changes = Array.from({ length: 5 }, (_, index) => change(index + 1));
    const ids = changes.map((item) => item.id);
    const earlier = await pool.connect();
    try {
      await earlier.query("BEGIN");
      for (const item of changes.slice(0, 3)) {
        await earlier.query(
          "INSERT INTO action_log (id, configuration_id, batch_id, revision, submitted_by, actor, intent, payload, inverse, provenance, recorded_ts) VALUES ($1,$2,$3,1,$4,$5,$6,$7,$8,$9,$10)",
          [item.id, configId, randomUUID(), person, JSON.stringify(item.actor), item.intent, JSON.stringify(item.payload), JSON.stringify(item.inverse), JSON.stringify(item.provenance), item.ts],
        );
      }
      const later = server.inject({ method: "POST", url: `/configurations/${configId}/actions`, headers: bearer(person), payload: { batchId: randomUUID(), revision: 2, actions: changes } });
      // The later one now stands behind the earlier one's first change.
      await vi.waitFor(async () => { expect(await waitingForAnother()).toBeGreaterThan(0); }, { timeout: 8_000, interval: 20 });
      await earlier.query(keep ? "COMMIT" : "ROLLBACK");
      const answer = await later;
      expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200);
      expect(answer.json<{ data: { accepted: number } }>().data.accepted).toBe(accepted);
    } finally {
      earlier.release();
    }
    expect(await storedIds(configId)).toEqual(ids);
  }, 30_000);

  it("keeps the order over many overlapping requests that all begin at the same change", async () => {
    let waits = 0, most = 0, both = 0;
    for (let round = 0; round < 40; round += 1) {
      const { person, configId } = await plannersLayout();
      const changes = Array.from({ length: 120 }, (_, index) => change(index + 1, 900));
      let inTheAir = 0, watching = true;
      const watch = (async () => { while (watching) { waits = Math.max(waits, await waitingForAnother()); await pause(1); } })();
      const answers = await Promise.all([40, 120, 60, 90, 20, 75].map(async (length, index) => {
        await pause(((round * 7 + index * 5) % 11));
        inTheAir += 1; most = Math.max(most, inTheAir);
        const answer = await server.inject({ method: "POST", url: `/configurations/${configId}/actions`, headers: bearer(person), payload: { batchId: randomUUID(), revision: index, actions: changes.slice(0, length) } });
        inTheAir -= 1;
        expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200);
        return answer.json<{ data: { accepted: number; duplicates: number } }>().data;
      }));
      watching = false;
      await watch;
      if (answers.filter((answer) => answer.accepted > 0).length > 1) both += 1;
      expect(answers.reduce((sum, answer) => sum + answer.accepted, 0)).toBe(120);
      expect(await storedIds(configId), `round ${String(round)}`).toEqual(changes.map((item) => item.id));
    }
    note({ what: "overlapping requests", rounds: 40, mostInTheAir: most, mostWaitingAtOnce: waits, roundsStoredByMoreThanOneRequest: both });
    expect(waits).toBeGreaterThan(0);
  }, 180_000);

  function seeded(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let mixed = Math.imul(state ^ (state >>> 15), state | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
    };
  }

  it("holds every change once and in order when the planner's own sender speaks to the route over a network that loses requests and answers", async () => {
    let mostTogether = 0, neverSent = 0, answersLost = 0, requests = 0, waits = 0;
    for (let seed = 1; seed <= 10; seed += 1) {
      const next = seeded(seed);
      const { person, configId } = await plannersLayout();
      resetActionLogSyncForTests();
      useActionLogStore.getState().reset();
      useActionLogStore.getState().beginLog(configId);
      let healthy = false, inTheAir = 0, watching = true;
      const watch = (async () => { while (watching) { waits = Math.max(waits, await waitingForAnother()); await pause(3); } })();
      const post: ActionLogPost = async (layout, batch) => {
        requests += 1;
        inTheAir += 1;
        mostTogether = Math.max(mostTogether, inTheAir);
        try {
          const fate = healthy ? 1 : next();
          if (!healthy) await pause(next() * 40);
          if (fate < 0.15) { neverSent += 1; throw Object.assign(new Error("the request never left"), { status: 0 }); }
          const answer = await server.inject({ method: "POST", url: `/configurations/${layout}/actions`, headers: bearer(person), payload: batch });
          if (!healthy) await pause(next() * 40);
          if (fate < 0.3) { answersLost += 1; throw Object.assign(new Error("the answer was lost"), { status: 0 }); }
          const body = answer.json<{ data: Awaited<ReturnType<ActionLogPost>>; details?: unknown }>();
          if (answer.statusCode !== 200) throw Object.assign(new Error("refused"), { status: answer.statusCode, details: body.details, body });
          return body.data;
        } finally {
          inTheAir -= 1;
        }
      };
      const good: string[] = [], refused: string[] = [];
      for (let n = 1; n <= 140; n += 1) {
        const roll = next();
        // A few can never be stored (a NUL), a few are larger than one request's usual load.
        const item = roll < 0.03 ? { ...change(n), payload: { n, note: "a\u0000b" } } : change(n, roll < 0.07 ? 290_000 : 200 + Math.floor(next() * 3_000));
        (roll < 0.03 ? refused : good).push(item.id);
        useActionLogStore.getState().append(item);
        if (next() < 0.6) void flushActionLog({ revision: n, post });
        await pause(next() * 12);
      }
      healthy = true;
      const unsent = (): number => useActionLogStore.getState().entries.length - useActionLogStore.getState().sentCount;
      for (let guard = 0; guard < 200 && (unsent() > 0 || inTheAir > 0); guard += 1) { await flushActionLog({ revision: 200 + guard, post }); await pause(25); }
      watching = false;
      await watch;
      expect(unsent(), `seed ${String(seed)}`).toBe(0);
      expect(await storedIds(configId), `seed ${String(seed)}`).toEqual(good);
      expect(useActionLogStore.getState().setAside.map((item) => item.action.id), `seed ${String(seed)}`).toEqual(refused);
    }
    resetActionLogSyncForTests();
    note({ what: "the planner's sender on the route", sessions: 10, changes: 1_400, requests, mostTogether, neverSent, answersLost, mostWaitingAtOnce: waits });
    expect(mostTogether).toBeGreaterThan(2);
  }, 240_000);
});
