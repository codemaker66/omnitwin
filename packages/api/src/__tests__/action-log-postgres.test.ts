import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ACTION_LOG_MAX_REQUEST_BYTES } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { actionLogRoutes } from "../routes/action-log.js";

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
    expect(written.json()).toEqual({ data: { accepted: 1, duplicates: 0 } });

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
    expect(written.json()).toEqual({ data: { accepted: 41, duplicates: 0 } });

    // The next save boundary sends the same entries again under a new batch.
    const retried = await server.inject({
      method: "POST", url: `/configurations/${configId}/actions`, headers: bearer(planner),
      payload: { batchId: randomUUID(), revision: 4, actions },
    });
    expect(retried.statusCode, retried.body.slice(0, 600)).toBe(200);
    expect(retried.json()).toEqual({ data: { accepted: 0, duplicates: 41 } });

    const rows = await db.select({ id: schema.actionLog.id, intent: schema.actionLog.intent })
      .from(schema.actionLog).where(eq(schema.actionLog.configurationId, configId)).orderBy(schema.actionLog.ordinal);
    expect(rows.map((row) => row.id)).toEqual(actions.map((action) => action.id));
    expect(rows[0]?.intent).toBe("object.batch");
  });
});
