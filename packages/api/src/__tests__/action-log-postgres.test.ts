import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ACTION_LOG_MAX_BATCH,
  ACTION_LOG_MAX_REQUEST_BYTES,
  ACTION_MAX_BYTES,
  ACTION_MAX_DEPTH,
  jsonDepth,
  storedJsonBytes,
  utf8ByteLength,
} from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { validateEnv } from "../env.js";
import { ACTION_LOG_READ_PAGE_BYTES, actionLogRoutes, readPageStatement } from "../routes/action-log.js";

/** One node of a plan from EXPLAIN (ANALYZE, FORMAT JSON). */
interface PlanNode {
  readonly "Node Type": string;
  readonly "Relation Name"?: string;
  readonly "Actual Rows": number;
  readonly "Actual Loops": number;
  readonly "Rows Removed by Filter"?: number;
  readonly "Rows Removed by Join Filter"?: number;
  readonly Plans?: readonly PlanNode[];
}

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
  /** Every fixture row this suite makes, removed when it ends: the database
   *  is shared with other suites and people. */
  const made = { venues: [] as string[], spaces: [] as string[], users: [] as string[], configurations: [] as string[] };

  afterAll(async () => {
    await server?.close();
    if (made.venues.length > 0) {
      await db.transaction(async (tx) => {
        if (made.configurations.length > 0) {
          await tx.delete(schema.actionLog).where(inArray(schema.actionLog.configurationId, made.configurations));
          await tx.delete(schema.configurations).where(inArray(schema.configurations.id, made.configurations));
        }
        if (made.spaces.length > 0) await tx.delete(schema.spaces).where(inArray(schema.spaces.id, made.spaces));
        await tx.delete(schema.venues).where(inArray(schema.venues.id, made.venues));
        if (made.users.length > 0) await tx.delete(schema.users).where(inArray(schema.users.id, made.users));
      });
    }
    await pool?.end();
  });

  /** A planner's own layout at a venue of its own. */
  async function plannersLayout(): Promise<{ readonly planner: Actor; readonly configId: string }> {
    const venueId = randomUUID();
    made.venues.push(venueId);
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY action log", slug: `action-log-${venueId}`, address: "Disposable fixture" });
    const spaceId = randomUUID();
    made.spaces.push(spaceId);
    await db.insert(schema.spaces).values({
      id: spaceId, venueId, name: "Grand Hall", slug: `room-${spaceId}`, widthM: "21", lengthM: "10.5", heightM: "7",
      floorPlanOutline: OUTLINE, sortOrder: 0,
    });
    const plannerId = randomUUID();
    made.users.push(plannerId);
    await db.insert(schema.users).values({ id: plannerId, email: `${plannerId}@action-log.invalid`, name: "Fixture planner", role: "planner", venueId: null });
    const [config] = await db.insert(schema.configurations).values({
      venueId, spaceId, userId: plannerId, name: "TEST ONLY dinner", layoutStyle: "custom", isPublicPreview: false, visibility: "private",
    }).returning({ id: schema.configurations.id });
    if (config === undefined) throw new Error("Configuration fixture missing");
    made.configurations.push(config.id);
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

  it("stores an action nested exactly as deep as an action may be and reads it back as sent; one level deeper is refused by name, the same to anyone, and stores nothing", async () => {
    const { planner, configId } = await plannersLayout();
    const small = () => gesture(planner.id, "Edit note", [piece(1, 0)], []);
    /** `levels` records round `true`: `levels + 1` deep. */
    const chain = (levels: number): unknown => {
      let value: unknown = true;
      for (let level = 0; level < levels; level += 1) value = { next: value };
      return value;
    };
    // An action is one level and its payload the next.
    const deepest = { ...small(), payload: chain(ACTION_MAX_DEPTH - 2) };
    expect(jsonDepth(deepest)).toBe(ACTION_MAX_DEPTH);
    const written = await post(planner, configId, [deepest]);
    expect(written.statusCode, written.body.slice(0, 600)).toBe(200);
    expect(written.json()).toEqual({ data: { accepted: 1, duplicates: 0, limits: LIMITS } });
    const read = await server.inject({ method: "GET", url: `/configurations/${configId}/actions`, headers: bearer(planner) });
    expect(read.statusCode, read.body.slice(0, 600)).toBe(200);
    const entries = read.json<{ data: { entries: readonly Record<string, unknown>[] } }>().data.entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ id: deepest.id, payload: deepest.payload, inverse: deepest.inverse });

    const tooDeep = { ...small(), payload: chain(ACTION_MAX_DEPTH - 1) };
    expect(jsonDepth(tooDeep)).toBe(ACTION_MAX_DEPTH + 1);
    // One body, byte for byte, sent by the planner and then by a stranger.
    const refusedBody = JSON.stringify({ batchId: randomUUID(), revision: 5, actions: [small(), tooDeep] });
    const sendRefused = (sender: Actor) => server.inject({
      method: "POST", url: `/configurations/${configId}/actions`,
      headers: { ...bearer(sender), "content-type": "application/json" }, payload: refusedBody,
    });
    const refused = await sendRefused(planner);
    expect(refused.statusCode, refused.body.slice(0, 300)).toBe(400);
    expect(refused.json()).toEqual({
      error: "Invalid action batch",
      code: "VALIDATION_ERROR",
      details: [{ code: "custom", path: ["actions", 1, "payload"], message: `nested deeper than ${String(ACTION_MAX_DEPTH + 2)} levels` }],
      limits: LIMITS,
    });
    expect(await storedIds(configId)).toEqual([deepest.id]);

    // Someone with no part in the layout is told the same about the same
    // body, and nothing of the layout; with a body the route takes, that the
    // layout is not theirs.
    const stranger = (await plannersLayout()).planner;
    const toAStranger = await sendRefused(stranger);
    expect(toAStranger.statusCode).toBe(400);
    expect(toAStranger.body).toBe(refused.body);
    expect((await post(stranger, configId, [small()])).statusCode).toBe(403);
    expect(await storedIds(configId)).toEqual([deepest.id]);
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

  it("answers 500 without limits when PostgreSQL fails for any other reason, so the planner waits rather than gives up", async () => {
    for (const code of ["23503", "40001"]) {
      const failing = new Proxy(db, {
        get(target, property, receiver) {
          if (property !== "insert") return Reflect.get(target, property, receiver) as unknown;
          const failure = Object.assign(new Error("Failed query: insert into action_log"), { cause: { code } });
          return () => ({ values: () => ({ onConflictDoNothing: () => ({ returning: () => Promise.reject(failure) }) }) });
        },
      });
      const app = Fastify();
      await app.register(actionLogRoutes, { db: failing, prefix: "/configurations/:configId/actions" });
      await app.ready();
      try {
        const { planner, configId } = await plannersLayout();
        const answer = await app.inject({
          method: "POST", url: `/configurations/${configId}/actions`, headers: bearer(planner),
          payload: { batchId: randomUUID(), revision: 5, actions: [gesture(planner.id, "Edit note", [piece(1, 0)], [])] },
        });
        expect(answer.statusCode, code).toBe(500);
        expect(answer.json<{ limits?: unknown }>().limits, code).toBeUndefined();
      } finally {
        await app.close();
      }
    }
  });

  it("refuses by name an action of numbers under the cap by its JSON and over it as stored, and a null payload", async () => {
    const { planner, configId } = await plannersLayout();
    const numbers = { ...gesture(planner.id, "Edit note", [], []), payload: Array.from({ length: 10_000 }, () => 1e308) };
    expect(utf8ByteLength(JSON.stringify(numbers))).toBeLessThan(ACTION_MAX_BYTES);
    const refused = await post(planner, configId, [numbers]);
    expect(refused.statusCode, refused.body.slice(0, 300)).toBe(400);
    expect(refused.json<{ details: readonly { readonly path: readonly unknown[] }[]; limits: unknown }>())
      .toMatchObject({ details: [{ path: ["actions", 0] }], limits: LIMITS });

    const empty = await post(planner, configId, [{ ...gesture(planner.id, "Edit note", [], []), payload: null }]);
    expect(empty.statusCode, empty.body.slice(0, 300)).toBe(400);
    expect(empty.json<{ details: readonly { readonly path: readonly unknown[] }[] }>().details.map((issue) => issue.path))
      .toEqual([["actions", 0, "payload"]]);
    expect(await storedIds(configId)).toEqual([]);
  });

  it("stores an action exactly at the cap in multi-byte text, refuses one byte over by name, and states its limits", async () => {
    const { planner, configId } = await plannersLayout();
    // Sized by the JSON as PostgreSQL stores it, the cap's own measure.
    const ofBytes = (bytes: number) => {
      const base = gesture(planner.id, "Edit note", [], []);
      const room = bytes - storedJsonBytes({ ...base, payload: "" });
      const emoji = Math.floor(room / 4);
      const twoByte = Math.floor((room - emoji * 4) / 2);
      return { ...base, payload: "\u{1F95C}".repeat(emoji) + "é".repeat(twoByte) + "a".repeat(room - emoji * 4 - twoByte * 2) };
    };
    const atCap = ofBytes(ACTION_MAX_BYTES);
    expect(storedJsonBytes(atCap)).toBe(ACTION_MAX_BYTES);
    expect(utf8ByteLength(JSON.stringify(atCap))).toBeLessThan(ACTION_MAX_BYTES);
    const taken = await post(planner, configId, [atCap]);
    expect(taken.statusCode, taken.body.slice(0, 300)).toBe(200);
    expect(taken.json()).toEqual({ data: { accepted: 1, duplicates: 0, limits: LIMITS } });

    const over = ofBytes(ACTION_MAX_BYTES + 1);
    expect(storedJsonBytes(over)).toBe(ACTION_MAX_BYTES + 1);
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

  it("sends a read as JSON, and an entry with no inverse with its inverse as null", async () => {
    const { planner, configId } = await plannersLayout();
    const action = { ...gesture(planner.id, "Summarise", [], []), inverse: null };
    expect((await post(planner, configId, [action])).statusCode).toBe(200);
    const answer = await server.inject({ method: "GET", url: `/configurations/${configId}/actions`, headers: bearer(planner) });
    expect(answer.headers["content-type"]).toBe("application/json; charset=utf-8");
    const [entry] = answer.json<{ data: Page }>().data.entries as readonly Record<string, unknown>[];
    expect(entry?.["inverse"]).toBeNull();
  });

  it("ends a page at its row limit: three small rows at a limit of two, and 101 rows at the default of 100", async () => {
    const three = await plannersLayout();
    const small: string[] = [];
    for (let n = 0; n < 3; n += 1) small.push(await storeEntry(three.configId, three.planner.id, 10, null));
    const two = await server.inject({ method: "GET", url: `/configurations/${three.configId}/actions?limit=2`, headers: bearer(three.planner) });
    const twoPage = two.json<{ data: Page }>().data;
    expect(twoPage.entries.map((entry) => entry.id)).toEqual(small.slice(0, 2));
    expect(twoPage.hasMore).toBe(true);

    const many = await plannersLayout();
    const ids: string[] = [];
    for (let n = 0; n < 101; n += 1) ids.push(await storeEntry(many.configId, many.planner.id, 10, null));
    const first = await readPage(many.planner, many.configId);
    expect(first.entries.map((entry) => entry.id)).toEqual(ids.slice(0, 100));
    expect(first.hasMore).toBe(true);
    const rest = await readPage(many.planner, many.configId, first.nextAfter);
    expect(rest.entries.map((entry) => entry.id)).toEqual(ids.slice(100));
    expect(rest.hasMore).toBe(false);
  });

  it("counts every number at exactly the length PostgreSQL writes for it, never less", async () => {
    // A fixed stream of numbers: the extremes, negative zero, integers past
    // 2^53, long fractions, and exponents of both signs.
    const numbers: number[] = [
      1e308, -1e308, Number.MAX_VALUE, -Number.MAX_VALUE, 5e-324, -5e-324, Number.MIN_VALUE, 0, -0,
      2 ** 53, 2 ** 53 + 2, -(2 ** 60), 2 ** 64, 1e21, 1e20 + 1, 123456789012345680000, 0.1 + 0.2, 1 / 3,
      6.123233995736766e-17, -1.8369701987210297e-16, 1e-7, -1.5e-7, 1e-6, 123.456, 1.7976931348623157e308,
    ];
    let seed = 20_261_212;
    const next = (): number => { seed = (seed * 16_807) % 2_147_483_647; return seed / 2_147_483_647; };
    for (let n = 0; n < 4_000; n += 1) {
      const sign = next() < 0.5 ? -1 : 1;
      const value = n % 4 === 0 ? sign * next() * 10 ** Math.floor(next() * 616 - 308)
        : n % 4 === 1 ? sign * Math.floor(next() * 2 ** 63)
        : n % 4 === 2 ? sign * (next() / 3) * 10 ** Math.floor(next() * 40 - 20)
        : sign * Number.parseFloat(`${(next() * 9 + 1).toFixed(Math.floor(next() * 17))}e${String(Math.floor(next() * 640 - 320))}`);
      numbers.push(Number.isFinite(value) ? value : sign);
    }
    const written = await pool.query<{ bytes: number }>(
      "SELECT octet_length(element::text) AS bytes FROM jsonb_array_elements($1::jsonb) WITH ORDINALITY AS t(element, position) ORDER BY position",
      [JSON.stringify(numbers)],
    );
    const actual = written.rows.map((row) => row.bytes);
    expect(actual).toHaveLength(numbers.length);
    const counted = numbers.map((value) => storedJsonBytes(value));
    expect(numbers.filter((_, index) => (counted[index] ?? 0) < (actual[index] ?? 0))).toEqual([]);
    expect(counted).toEqual(actual);

    // Whole values: separators, escapes, multi-byte text and nesting.
    const values: readonly unknown[] = [
      numbers.slice(0, 500),
      { label: "Place \"Round\" \\ table\n\u0001", notes: "Café \u{1F95C}", nested: { a: [1e21, 5e-324, null, true, {}, []] } },
      { "é\"\n": 1, "\u{1F95C} table": { "tab\there": [1.5e21] } },
      { added: [{ object: { positionX: -8.12345678901234, rotationY: 6.123233995736766e-17 }, index: 0 }] },
    ];
    for (const value of values) {
      const result = await pool.query<{ bytes: number }>("SELECT octet_length($1::jsonb::text) AS bytes", [JSON.stringify(value)]);
      expect(storedJsonBytes(value)).toBe(result.rows[0]?.bytes);
    }
  });

  /** The nodes of the route's own page statement as PostgreSQL ran it. */
  async function planOf(configId: string, after: number, limit: number): Promise<readonly PlanNode[]> {
    const result = await db.execute(sql`EXPLAIN (ANALYZE, FORMAT JSON) ${readPageStatement(configId, after, limit)}`);
    const plan = (result.rows[0] as { "QUERY PLAN": readonly { readonly Plan: PlanNode }[] } | undefined)?.["QUERY PLAN"][0]?.Plan;
    if (plan === undefined) throw new Error("no plan");
    const nodes: PlanNode[] = [];
    const stack: PlanNode[] = [plan];
    for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
      nodes.push(node);
      stack.push(...(node.Plans ?? []));
    }
    return nodes;
  }

  it("reads a page of a long layout's log by its own rows: no step on the log returns more than the limit and one", async () => {
    const { planner, configId } = await plannersLayout();
    await pool.query(
      `INSERT INTO action_log (id, configuration_id, batch_id, revision, submitted_by, actor, intent, payload, inverse, provenance, recorded_ts)
       SELECT gen_random_uuid(), $1, gen_random_uuid(), 1, $2, '{"kind":"operator"}', 'object.place', '{"n":1}', NULL, '{"surface":"planner"}', now()
         FROM generate_series(1, 3000)`,
      [configId, planner.id],
    );
    const nodes = await planOf(configId, 0, 100);
    const onTheLog = nodes.filter((node) => node["Relation Name"] === "action_log");
    expect(onTheLog.length).toBeGreaterThan(0);
    expect(onTheLog.filter((node) => node["Actual Rows"] > 101).map((node) => `${node["Node Type"]}: ${String(node["Actual Rows"])}`)).toEqual([]);
    expect(nodes.filter((node) => node["Rows Removed by Join Filter"] !== undefined).map((node) => node["Node Type"])).toEqual([]);
    const page = await readPage(planner, configId);
    expect(page.entries).toHaveLength(100);
    expect(page.hasMore).toBe(true);

    // A page from the middle steps through the index as the first does: the
    // rows the walk's step reads and throws away, over all its loops, stay
    // within the limit and one. The step is the one scan on the log that runs
    // once per row of the page. Whether more is stored is asked once, and with
    // fresh statistics PostgreSQL may answer it with a scan of the table, which
    // throws away the layout's own earlier rows and says nothing about the
    // walk. The middle row is found by its number, not by its text: in text
    // order a layout numbered across a power of ten puts "10000" before "9999".
    const middle = await pool.query<{ ordinal: string }>(
      "SELECT ordinal::text FROM action_log WHERE configuration_id = $1 ORDER BY action_log.ordinal OFFSET 1499 LIMIT 1", [configId]);
    const after = Number(middle.rows[0]?.ordinal);
    const walkSteps = (await planOf(configId, after, 100))
      .filter((node) => node["Relation Name"] === "action_log" && node["Actual Loops"] > 1);
    expect(walkSteps.length).toBeGreaterThan(0);
    const discarded = walkSteps.reduce((sum, node) => sum + (node["Rows Removed by Filter"] ?? 0) * node["Actual Loops"], 0);
    expect(discarded).toBeLessThanOrEqual(101);
  });

  it("counts the history's writes apart from the layout's saves: either allowance used up, the other still answers", async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    // The whole server, with the limiter it runs with.
    process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";
    const { buildServer } = await import("../index.js");
    const whole: FastifyInstance = await buildServer(validateEnv({ NODE_ENV: "test", DATABASE_URL: target, JWT_SECRET: process.env["JWT_SECRET"] }));
    try {
      const send = async (planner: Actor, method: "GET" | "POST", url: string, payload?: object) =>
        (await whole.inject({ method, url, headers: bearer(planner), ...(payload === undefined ? {} : { payload }) })).statusCode;
      const chair = { assetDefinitionId: CHAIR, positionX: 0.5, positionY: 0, positionZ: 1, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0 };
      const saveLayout = (planner: Actor, configId: string) =>
        send(planner, "POST", `/configurations/${configId}/objects/batch`, { expectedRevision: 1, objects: [chair] });
      const writeHistory = (planner: Actor, configId: string) =>
        send(planner, "POST", `/configurations/${configId}/actions`, { batchId: randomUUID(), revision: 1, actions: [gesture(planner.id, "Place", [piece(1, 0)], [])] });

      // A person's first request on a route is counted by its address, before
      // the server knows whose it is; those after it are theirs: a hundred for
      // the history, 120 for the saves, a hundred for most other requests.
      const first = await plannersLayout();
      const history: number[] = [];
      for (let n = 0; n < 102; n += 1) history.push(await writeHistory(first.planner, first.configId));
      expect(history).toEqual([...Array<number>(101).fill(200), 429]);
      expect(await saveLayout(first.planner, first.configId)).toBe(200);

      // Every save after the first names a revision the layout has left behind:
      // it is refused for that (409), and it counts all the same.
      const second = await plannersLayout();
      const saves: number[] = [];
      for (let n = 0; n < 122; n += 1) saves.push(await saveLayout(second.planner, second.configId));
      expect(saves).toEqual([200, ...Array<number>(120).fill(409), 429]);
      expect(await writeHistory(second.planner, second.configId)).toBe(200);

      // With the hundred that most requests share used up, both still answer.
      const third = await plannersLayout();
      const reads: number[] = [];
      for (let n = 0; n < 102; n += 1) reads.push(await send(third.planner, "GET", `/configurations/${third.configId}/objects`));
      expect(reads).toEqual([...Array<number>(101).fill(200), 429]);
      expect(await saveLayout(third.planner, third.configId)).toBe(200);
      expect(await writeHistory(third.planner, third.configId)).toBe(200);
    } finally {
      await whole.close();
    }
  }, 180_000);

  it("stops weighing at the first row past the budget: behind 62 heavy rows the walk visits two", async () => {
    // Rows as heavy as numbers made them before the cap counted the stored
    // form: each about 3.3 MB of text as stored, so two pass the budget.
    const heavyPayload = Array.from({ length: 10_600 }, () => 1e308);
    const { planner, configId } = await plannersLayout();
    await db.insert(schema.actionLog).values(Array.from({ length: 62 }, () => ({
      id: randomUUID(), configurationId: configId, batchId: randomUUID(), revision: 1, submittedBy: planner.id,
      actor: { kind: "operator" }, intent: "object.place", payload: heavyPayload, inverse: null,
      provenance: { surface: "planner" }, recordedTs: new Date(),
    })));
    const page = await readPage(planner, configId);
    expect(page.entries).toHaveLength(1);
    expect(page.hasMore).toBe(true);
    // The walk is the recursive union: the page's one row, and the row whose
    // weight passed the budget. Weighing all 62 would make it 62.
    const walk = (await planOf(configId, 0, 100)).filter((node) => node["Node Type"] === "Recursive Union");
    expect(walk.map((node) => node["Actual Rows"])).toEqual([2]);
  });

  it("never sends a page heavier than the budget plus one stored row at the cap", async () => {
    const { planner, configId } = await plannersLayout();
    // Actions of numbers taken at the cap as stored: each row's text, as the read
    // weighs and sends it, is the cap's worth, not 44 times it.
    const base = { ...gesture(planner.id, "Edit note", [], []), payload: [] as number[] };
    const each = storedJsonBytes(1.2345678901234567e300) + 2;
    const count = Math.floor((ACTION_MAX_BYTES - storedJsonBytes(base)) / each);
    const atCap = () => ({ ...gesture(planner.id, "Edit note", [], []), payload: Array.from({ length: count }, () => 1.2345678901234567e300) });
    for (let n = 0; n < 5; n += 1) {
      const answer = await post(planner, configId, [atCap()]);
      expect(answer.statusCode, answer.body.slice(0, 300)).toBe(200);
    }
    const stored = await weights(configId);
    expect(stored.every((bytes) => bytes <= ACTION_MAX_BYTES)).toBe(true);

    let after = 0;
    const seen: string[] = [];
    for (;;) {
      const page = await readPage(planner, configId, after);
      const weight = page.entries.reduce((sum, entry) => sum + (stored[seen.length + page.entries.indexOf(entry)] ?? 0), 0);
      expect(weight).toBeLessThanOrEqual(ACTION_LOG_READ_PAGE_BYTES + ACTION_MAX_BYTES);
      expect(page.entries.length === 1 || weight <= ACTION_LOG_READ_PAGE_BYTES).toBe(true);
      seen.push(...page.entries.map((entry) => entry.id));
      if (!page.hasMore) break;
      after = page.nextAfter;
    }
    expect(seen).toEqual(await storedIds(configId));
  });
});
