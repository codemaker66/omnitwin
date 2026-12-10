import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ACTION_LOG_MAX_BATCH, ACTION_LOG_MAX_REQUEST_BYTES, ACTION_MAX_BYTES, utf8ByteLength } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { ACTION_LOG_READ_PAGE_BYTES, actionLogRoutes } from "../routes/action-log.js";

/** What the route states about itself in its answers. */
const LIMITS = { actionBytes: ACTION_MAX_BYTES, requestBytes: ACTION_LOG_MAX_REQUEST_BYTES, batchActions: ACTION_LOG_MAX_BATCH };

// ---------------------------------------------------------------------------
// The action log's write on migrated PostgreSQL, given what the planner
// really records. One gesture is one action holding every piece it touched,
// both ways (lib/action-log.ts in the web app): "Lay out" for 90 guests is a
// single action of 99 pieces, about 89 kB, and a fill over the room's most
// rounds a few hundred kB. The web app's contract test
// (src/__tests__/action-log-contract.test.tsx) builds those with the
// planner's own builders and parses them with the same ActionLogBatchSchema
// this route runs; this file proves the route writes and reads them whole.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("The action log's tests require the explicit disposable platform database");
  }
}

/** This API server's body limit (index.ts). action-log-routes.test.ts holds
 *  the planner's request budget under the real server's figure. */
const SERVER_BODY_LIMIT = 2_000_000;
const OUTLINE = [{ x: -10, y: -5 }, { x: 10, y: -5 }, { x: 10, y: 5 }, { x: -10, y: 5 }];
/** Registered by migration 0067; present in every migrated database. */
const CHAIR = "7f1fb7a2-5210-57b1-9108-11255c059520";
const ROUND = "00000000-0000-4000-8000-0000000000aa";

interface Actor { readonly id: string; readonly role: string; readonly venueId: string | null; readonly platformRole: "none" }

function bearer(actor: Actor): { authorization: string } {
  return { authorization: `Bearer ${JSON.stringify({ ...actor, email: `${actor.id}@action-log.invalid` })}` };
}

type Piece = Readonly<Record<string, string | number | boolean | null>>;

/** A piece as the planner's editor holds it (EditorObject in the web app's
 *  editor store): a round with ten chairs round it, at full-precision
 *  coordinates as a pointer and the layout's trigonometry leave them. */
function piece(table: number, seat: number): Piece {
  const isTable = seat === 0;
  const angle = (seat - 1) * (Math.PI / 5);
  return {
    id: `local-${randomUUID()}`,
    assetDefinitionId: isTable ? ROUND : CHAIR,
    positionX: -8.12345678901234 + (table % 3) * 6.21 + (isTable ? 0 : Math.cos(angle) * 1.3),
    positionY: 0,
    positionZ: -3.98765432109876 + Math.floor(table / 3) * 3.37 + (isTable ? 0 : Math.sin(angle) * 1.3),
    rotationX: 0,
    rotationY: isTable ? 0 : angle + Math.PI / 2,
    rotationZ: 0,
    scale: 1,
    sortOrder: table * 11 + seat,
    clothed: isTable,
    clothStyle: isTable ? "white" : null,
    tableSetting: null,
    chairStyle: null,
    centerpiece: null,
    groupId: `group-${String(table)}`,
    notes: "",
  };
}

/** Rounds of ten, as Lay out places them. */
function rounds(tables: number): Piece[] {
  return Array.from({ length: tables }, (_, table) => Array.from({ length: 11 }, (_, seat) => piece(table, seat))).flat();
}

/** One sealed gesture as actionFromHistoryEntry (web lib/action-log.ts)
 *  builds it: the delta, and its mirror as the inverse. */
function gesture(userId: string, label: string, added: readonly Piece[], removed: readonly Piece[]) {
  const placedAdded = added.map((object, index) => ({ object, index }));
  const placedRemoved = removed.map((object, index) => ({ object, index }));
  const before = removed.map((object) => String(object["id"]));
  const after = added.map((object) => String(object["id"]));
  return {
    id: randomUUID(),
    actor: { kind: "operator", ref: userId },
    intent: removed.length === 0 ? "object.place" : added.length === 0 ? "object.remove" : "object.batch",
    payload: { label, added: placedAdded, removed: placedRemoved, updated: [], selectionBefore: before, selectionAfter: after },
    inverse: { label, added: placedRemoved, removed: placedAdded, updated: [], selectionBefore: after, selectionAfter: before },
    provenance: { surface: "planner" },
    ts: new Date().toISOString(),
  };
}

describe.skipIf(target === undefined)("the action log on migrated PostgreSQL: what the planner records is written", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `action_log_${randomUUID()}` });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify({ bodyLimit: SERVER_BODY_LIMIT });
    await server.register(actionLogRoutes, { db, prefix: "/configurations/:configId/actions" });
    await server.ready();
  });
  afterAll(async () => { await server?.close(); await pool?.end(); });

  /** A planner's own layout at a venue of its own. */
  async function plannersLayout(): Promise<{ readonly planner: Actor; readonly configId: string }> {
    const venueId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY action log", slug: `action-log-${venueId}`, address: "Disposable fixture" });
    const spaceId = randomUUID();
    await db.insert(schema.spaces).values({
      id: spaceId, venueId, name: "Grand Hall", slug: `room-${spaceId}`, widthM: "21", lengthM: "10.5", heightM: "7",
      floorPlanOutline: OUTLINE, sortOrder: 0,
    });
    const plannerId = randomUUID();
    await db.insert(schema.users).values({ id: plannerId, email: `${plannerId}@action-log.invalid`, name: "Fixture planner", role: "planner", venueId: null });
    const [config] = await db.insert(schema.configurations).values({
      venueId, spaceId, userId: plannerId, name: "TEST ONLY dinner", layoutStyle: "custom", isPublicPreview: false, visibility: "private",
    }).returning({ id: schema.configurations.id });
    if (config === undefined) throw new Error("Configuration fixture missing");
    return { planner: { id: plannerId, role: "planner", venueId: null, platformRole: "none" }, configId: config.id };
  }

  it("writes Lay out for 90 guests, 9 rounds and 90 chairs in one action, and reads it back as it was sent", async () => {
    const { planner, configId } = await plannersLayout();
    const layOut = gesture(planner.id, "Place 99 items", rounds(9), []);

    const written = await server.inject({
      method: "POST", url: `/configurations/${configId}/actions`, headers: bearer(planner),
      payload: { batchId: randomUUID(), revision: 2, actions: [layOut] },
    });
    expect(written.statusCode, written.body.slice(0, 600)).toBe(200);
    expect(written.json()).toEqual({ data: { accepted: 1, duplicates: 0, limits: LIMITS } });

    const read = await server.inject({ method: "GET", url: `/configurations/${configId}/actions`, headers: bearer(planner) });
    expect(read.statusCode, read.body.slice(0, 600)).toBe(200);
    const entries = read.json<{ data: { entries: readonly Record<string, unknown>[] } }>().data.entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ id: layOut.id, intent: "object.place", payload: layOut.payload, inverse: layOut.inverse });
  });

  it("writes a fill over the room's most rounds with the rest of a save's tail in one request, and a retry duplicates nothing", async () => {
    const { planner, configId } = await plannersLayout();
    // 14 rounds of ten set anew: 154 pieces out and 154 in, in one gesture.
    const fill = gesture(planner.id, "Rearrange items", rounds(14), rounds(14));
    const tail = Array.from({ length: 40 }, (_, n) => gesture(planner.id, "Place Round Table", [piece(n, 0)], []));
    const actions = [fill, ...tail];
    const body = { batchId: randomUUID(), revision: 3, actions };
    expect(new TextEncoder().encode(JSON.stringify(body)).length).toBeLessThan(ACTION_LOG_MAX_REQUEST_BYTES);

    const written = await server.inject({ method: "POST", url: `/configurations/${configId}/actions`, headers: bearer(planner), payload: body });
    expect(written.statusCode, written.body.slice(0, 600)).toBe(200);
    expect(written.json()).toEqual({ data: { accepted: 41, duplicates: 0, limits: LIMITS } });

    // The next save boundary sends the same entries again under a new batch.
    const retried = await server.inject({
      method: "POST", url: `/configurations/${configId}/actions`, headers: bearer(planner),
      payload: { batchId: randomUUID(), revision: 4, actions },
    });
    expect(retried.statusCode, retried.body.slice(0, 600)).toBe(200);
    expect(retried.json()).toEqual({ data: { accepted: 0, duplicates: 41, limits: LIMITS } });

    const rows = await db.select({ id: schema.actionLog.id, intent: schema.actionLog.intent })
      .from(schema.actionLog).where(eq(schema.actionLog.configurationId, configId)).orderBy(schema.actionLog.ordinal);
    expect(rows.map((row) => row.id)).toEqual(actions.map((action) => action.id));
    expect(rows[0]?.intent).toBe("object.batch");
  });

  function post(planner: Actor, configId: string, actions: readonly unknown[]) {
    return server.inject({
      method: "POST", url: `/configurations/${configId}/actions`, headers: bearer(planner),
      payload: { batchId: randomUUID(), revision: 5, actions },
    });
  }

  async function storedIds(configId: string): Promise<readonly string[]> {
    const rows = await db.select({ id: schema.actionLog.id }).from(schema.actionLog)
      .where(eq(schema.actionLog.configurationId, configId)).orderBy(schema.actionLog.ordinal);
    return rows.map((row) => row.id);
  }

  it("answers 400 naming the entry, never 500, for every kind of entry PostgreSQL cannot store", async () => {
    const { planner, configId } = await plannersLayout();
    const small = () => gesture(planner.id, "Edit note", [piece(1, 0)], []);
    const cases: readonly { readonly label: string; readonly action: Record<string, unknown> }[] = [
      { label: "a NUL in a note", action: { ...small(), payload: { notes: "Table 5\u0000" } } },
      { label: "half an emoji", action: { ...small(), payload: { notes: "Nut allergy \uD83E" } } },
      { label: "an intent longer than its column", action: { ...small(), intent: `object.${"a".repeat(195)}` } },
      { label: "a time that is no date", action: { ...small(), ts: "2026-13-45T99:99:99.000Z" } },
    ];
    for (const { label, action } of cases) {
      const answer = await post(planner, configId, [action]);
      expect(answer.statusCode, `${label}: ${answer.body.slice(0, 300)}`).toBe(400);
      const body = answer.json<{ details?: readonly { readonly path?: readonly unknown[] }[]; limits?: unknown }>();
      expect(body.details?.[0]?.path?.slice(0, 2), label).toEqual(["actions", 0]);
      expect(body.limits, label).toEqual(LIMITS);
    }
    const revision = await server.inject({
      method: "POST", url: `/configurations/${configId}/actions`, headers: bearer(planner),
      payload: { batchId: randomUUID(), revision: 2_147_483_648, actions: [small()] },
    });
    expect(revision.statusCode, revision.body.slice(0, 300)).toBe(400);

    // Good, NUL, good: the refusal names the middle entry, and nothing is stored.
    const goodNulGood = [small(), { ...small(), payload: { notes: "\u0000" } }, small()];
    const mixed = await post(planner, configId, goodNulGood);
    expect(mixed.statusCode).toBe(400);
    expect(mixed.json<{ details: readonly { readonly path: readonly unknown[] }[] }>().details.map((issue) => issue.path.slice(0, 2)))
      .toEqual([["actions", 1]]);
    expect(await storedIds(configId)).toEqual([]);
  });

  it("answers 400 with its limits, never 500, when PostgreSQL refuses an insert for its data's shape", async () => {
    const refusing = new Proxy(db, {
      get(target, property, receiver) {
        if (property !== "insert") return Reflect.get(target, property, receiver) as unknown;
        const refusal = Object.assign(new Error("Failed query: insert into action_log"), { cause: { code: "22P05" } });
        return () => ({ values: () => ({ onConflictDoNothing: () => ({ returning: () => Promise.reject(refusal) }) }) });
      },
    });
    const app = Fastify();
    await app.register(actionLogRoutes, { db: refusing, prefix: "/configurations/:configId/actions" });
    await app.ready();
    try {
      const { planner, configId } = await plannersLayout();
      const answer = await app.inject({
        method: "POST", url: `/configurations/${configId}/actions`, headers: bearer(planner),
        payload: { batchId: randomUUID(), revision: 5, actions: [gesture(planner.id, "Edit note", [piece(1, 0)], [])] },
      });
      expect(answer.statusCode, answer.body.slice(0, 300)).toBe(400);
      expect(answer.json<{ code: string; details?: unknown; limits: unknown }>()).toMatchObject({ code: "VALIDATION_ERROR", limits: LIMITS });
      expect(answer.json<{ details?: unknown }>().details).toBeUndefined();
    } finally {
      await app.close();
    }
  });

  it("stores an action exactly at the cap in multi-byte text, refuses one byte over by name, and states its limits", async () => {
    const { planner, configId } = await plannersLayout();
    const ofBytes = (bytes: number) => {
      const base = gesture(planner.id, "Edit note", [], []);
      const room = bytes - utf8ByteLength(JSON.stringify({ ...base, payload: "" }));
      const emoji = Math.floor(room / 4);
      const twoByte = Math.floor((room - emoji * 4) / 2);
      return { ...base, payload: "\u{1F95C}".repeat(emoji) + "é".repeat(twoByte) + "a".repeat(room - emoji * 4 - twoByte * 2) };
    };
    const atCap = ofBytes(ACTION_MAX_BYTES);
    expect(utf8ByteLength(JSON.stringify(atCap))).toBe(ACTION_MAX_BYTES);
    const taken = await post(planner, configId, [atCap]);
    expect(taken.statusCode, taken.body.slice(0, 300)).toBe(200);
    expect(taken.json()).toEqual({ data: { accepted: 1, duplicates: 0, limits: LIMITS } });

    const over = ofBytes(ACTION_MAX_BYTES + 1);
    expect(utf8ByteLength(JSON.stringify(over))).toBe(ACTION_MAX_BYTES + 1);
    const refused = await post(planner, configId, [over]);
    expect(refused.statusCode).toBe(400);
    expect(refused.json<{ details: readonly { readonly path: readonly unknown[] }[]; limits: unknown }>())
      .toMatchObject({ details: [{ path: ["actions", 0] }], limits: LIMITS });
    expect(await storedIds(configId)).toEqual([atCap.id]);
  });

  /** A stored entry whose payload and inverse texts weigh `payloadBytes` and
   *  `inverseBytes` as PostgreSQL writes them out (a jsonb string is its
   *  characters between two quotes). Two-byte text, so bytes are not characters. */
  async function storeEntry(configId: string, plannerId: string, payloadBytes: number, inverseBytes: number | null): Promise<string> {
    const text = (bytes: number) => "é".repeat(Math.floor((bytes - 2) / 2)) + "a".repeat((bytes - 2) % 2);
    const id = randomUUID();
    await db.insert(schema.actionLog).values({
      id, configurationId: configId, batchId: randomUUID(), revision: 1, submittedBy: plannerId,
      actor: { kind: "operator" }, intent: "object.place", payload: text(payloadBytes),
      inverse: inverseBytes === null ? null : text(inverseBytes), provenance: { surface: "planner" }, recordedTs: new Date(),
    });
    return id;
  }

  async function weights(configId: string): Promise<readonly number[]> {
    const result = await pool.query<{ bytes: string }>(
      "SELECT (octet_length(payload::text) + coalesce(octet_length(inverse::text), 0))::text AS bytes FROM action_log WHERE configuration_id = $1 ORDER BY ordinal",
      [configId],
    );
    return result.rows.map((row) => Number(row.bytes));
  }

  interface Page { readonly entries: readonly { readonly id: string; readonly ordinal: number; readonly payload: unknown }[]; readonly nextAfter: number; readonly hasMore: boolean }

  async function readPage(planner: Actor, configId: string, after = 0): Promise<Page> {
    const answer = await server.inject({ method: "GET", url: `/configurations/${configId}/actions?after=${String(after)}`, headers: bearer(planner) });
    expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200);
    return answer.json<{ data: Page }>().data;
  }

  it("ends a read page at its byte budget: exactly at the budget is one page, one byte over is two, and the pages hold every row once in order", async () => {
    const half = ACTION_LOG_READ_PAGE_BYTES / 2;
    const exactly = await plannersLayout();
    const atBudget = [
      await storeEntry(exactly.configId, exactly.planner.id, half - 100, 100),
      await storeEntry(exactly.configId, exactly.planner.id, half, null),
      await storeEntry(exactly.configId, exactly.planner.id, 10, null),
    ];
    expect(await weights(exactly.configId)).toEqual([half, half, 10]);
    const first = await readPage(exactly.planner, exactly.configId);
    expect(first.entries.map((entry) => entry.id)).toEqual(atBudget.slice(0, 2));
    expect(first.hasMore).toBe(true);
    const second = await readPage(exactly.planner, exactly.configId, first.nextAfter);
    expect(second.entries.map((entry) => entry.id)).toEqual(atBudget.slice(2));
    expect(second.hasMore).toBe(false);
    expect(first.entries[1]?.payload).toBe("é".repeat((half - 2) / 2));

    const over = await plannersLayout();
    const overBudget = [
      await storeEntry(over.configId, over.planner.id, half, null),
      await storeEntry(over.configId, over.planner.id, half + 1, null),
    ];
    const one = await readPage(over.planner, over.configId);
    expect(one.entries.map((entry) => entry.id)).toEqual([overBudget[0]]);
    expect(one.hasMore).toBe(true);
    const two = await readPage(over.planner, over.configId, one.nextAfter);
    expect(two.entries.map((entry) => entry.id)).toEqual([overBudget[1]]);
    expect(two.hasMore).toBe(false);
    expect([...one.entries, ...two.entries].map((entry) => entry.ordinal)).toEqual([...one.entries, ...two.entries].map((entry) => entry.ordinal).sort((a, b) => a - b));
  });

  it("sends a single row larger than the budget alone, and refuses a limit above 100", async () => {
    const { planner, configId } = await plannersLayout();
    const big = await storeEntry(configId, planner.id, ACTION_LOG_READ_PAGE_BYTES + 1, null);
    const small = await storeEntry(configId, planner.id, 10, null);
    const first = await readPage(planner, configId);
    expect(first.entries.map((entry) => entry.id)).toEqual([big]);
    expect(first.hasMore).toBe(true);
    const second = await readPage(planner, configId, first.nextAfter);
    expect(second.entries.map((entry) => entry.id)).toEqual([small]);
    expect(second.hasMore).toBe(false);

    const tooMany = await server.inject({ method: "GET", url: `/configurations/${configId}/actions?limit=101`, headers: bearer(planner) });
    expect(tooMany.statusCode).toBe(400);
    const most = await server.inject({ method: "GET", url: `/configurations/${configId}/actions?limit=100`, headers: bearer(planner) });
    expect(most.statusCode).toBe(200);
  });

  it("reads back every field of an entry as the web reads it", async () => {
    const { planner, configId } = await plannersLayout();
    const action = { ...gesture(planner.id, "Place Round Table", [piece(3, 0)], []), payload: { label: "Place Round Table", notes: "Café \u{1F95C}" } };
    expect((await post(planner, configId, [action])).statusCode).toBe(200);
    const { entries } = await readPage(planner, configId);
    const [entry] = entries as readonly Record<string, unknown>[];
    expect(Object.keys(entry ?? {}).sort()).toEqual(
      ["actor", "batchId", "id", "intent", "inverse", "ordinal", "payload", "provenance", "receivedAt", "recordedTs", "revision", "submittedBy"],
    );
    expect(entry).toMatchObject({
      id: action.id, intent: action.intent, payload: action.payload, inverse: action.inverse,
      actor: action.actor, provenance: action.provenance, revision: 5, submittedBy: planner.id,
      recordedTs: new Date(action.ts).toISOString(),
    });
    expect(typeof entry?.["ordinal"]).toBe("number");
    expect(typeof entry?.["batchId"]).toBe("string");
    expect(Number.isNaN(Date.parse(String(entry?.["receivedAt"])))).toBe(false);
  });
});
