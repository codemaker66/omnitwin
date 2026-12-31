import Fastify, { type FastifyInstance } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { Client, Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { notificationRoutes } from "../routes/event-plan-lifecycle.js";
import { supplierShareRoutes } from "../routes/supplier-coordination.js";
import { notifyVenueRoles } from "../services/commercial-notifications.js";

// ---------------------------------------------------------------------------
// A supplier's response reaches the venue, on isolated PostgreSQL.
//
// A clarification request used to be stored on the pack and reach nobody:
// no notification was written, and no staff screen shows packs. The route
// now raises a venue notification for the people running the day, carrying
// the supplier's own words, and a notification that cannot be written never
// fails the supplier's response. Only real rows show either.
//
// Opt-in, isolated PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

// The inbox route below authenticates with the test-mode bearer.
process.env["NODE_ENV"] = "test";
const testUrl = process.env["VENVIEWER_ROUTE_TEST_DATABASE_URL"];
if (testUrl !== undefined) {
  const parsed = new URL(testUrl);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)
    || parsed.hostname !== "127.0.0.1" || parsed.port !== "55476"
    || parsed.pathname !== "/venviewer_route_atomicity_test"
    || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("Supplier response tests require their explicit isolated loopback database");
  }
}

const VENUE = "77777777-7777-4777-8777-777777777777";
const SUPPLIER = "77777777-7777-4777-8777-777777777701";
const HANDOFF = "77777777-7777-4777-8777-777777777702";
const PACK = "77777777-7777-4777-8777-777777777703";
const TOKEN_ID = "77777777-7777-4777-8777-777777777704";
const TOKEN = "supplierResponseToken_0123456789abcdefghijkl";

interface NotificationRow {
  readonly venue_id: string;
  readonly event_id: string | null;
  readonly change_id: string | null;
  readonly audience_role: string;
  readonly title: string;
  readonly body: string;
  readonly severity: string;
}

describe.skipIf(testUrl === undefined)("supplier responses reach the venue on isolated PostgreSQL", () => {
  let pool: Pool;
  let server: FastifyInstance;
  const fixtureSchema = `supplier_response_${randomUUID().replaceAll("-", "")}`;
  const tables: PgTable[] = [
    schema.venues, schema.suppliers, schema.handoffPacks, schema.snapshotDiffs,
    schema.supplierCoordinationPacks, schema.supplierCoordinationPackItems, schema.supplierCoordinationShareTokens,
    schema.supplierAcknowledgements, schema.eventPlanNotifications, schema.generalAuditLog,
    schema.events, schema.eventPlanNotificationReads,
    // The bell list asks of each bell whether the Diary move it announced was
    // replaced (routes/event-plan-lifecycle.ts), so it reads the change feed too.
    schema.eventPlanChanges,
  ];

  beforeAll(async () => {
    pool = new Pool({
      connectionString: testUrl, application_name: fixtureSchema, max: 4,
      options: `-c search_path=${fixtureSchema}`,
    });
    await pool.query(`CREATE SCHEMA "${fixtureSchema}"`);
    for (const table of tables) {
      const config = getTableConfig(table);
      const columns = config.columns.map((column) => {
        let defaultSql = "";
        if (column.name === "id") defaultSql = " primary key default gen_random_uuid()";
        else if (column.name === "created_at" || column.name === "updated_at" || column.name === "compiled_at") defaultSql = " default now()";
        return `"${column.name}" ${column.getSQLType()}${defaultSql}`;
      });
      await pool.query(`CREATE TABLE "${config.name}" (${columns.join(", ")})`);
    }
    const db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(supplierShareRoutes, { db, prefix: "/supplier-share" });
    await server.register(notificationRoutes, { db, prefix: "/notifications" });
    await server.ready();
  }, 120_000);

  beforeEach(async () => {
    await pool.query(`TRUNCATE venues, suppliers, handoff_packs, snapshot_diffs, supplier_coordination_packs,
      supplier_coordination_pack_items, supplier_coordination_share_tokens, supplier_acknowledgements,
      event_plan_notifications, general_audit_log`);
    await pool.query("INSERT INTO venues (id, name, slug) VALUES ($1, 'Trades Hall Glasgow', 'trades-hall')", [VENUE]);
    await pool.query(
      "INSERT INTO suppliers (id, venue_id, name, category, contact_name, email) VALUES ($1, $2, 'Bloom & Co', 'florist', 'Sam', 'sam@example.test')",
      [SUPPLIER, VENUE],
    );
    await pool.query("INSERT INTO handoff_packs (id, version, snapshot_hash, source_label, summary) VALUES ($1, 1, $2, 'Approved snapshot v1', 'Handoff')", [HANDOFF, "a".repeat(64)]);
    await pool.query(
      `INSERT INTO supplier_coordination_packs (id, venue_id, handoff_pack_id, supplier_id, title, status,
        source_snapshot_hash, source_digest, source_label, safe_status, issued_at, expires_at)
       VALUES ($1, $2, $3, $4, 'Flowers for the Grand Hall dinner', 'issued', $5, $6, 'Approved snapshot v1',
        'supplier_safe_operations_handoff', now(), now() + interval '7 days')`,
      [PACK, VENUE, HANDOFF, SUPPLIER, "a".repeat(64), "b".repeat(64)],
    );
    await pool.query(
      "INSERT INTO supplier_coordination_share_tokens (id, pack_id, token_hash, token_prefix) VALUES ($1, $2, $3, $4)",
      [TOKEN_ID, PACK, createHash("sha256").update(TOKEN, "utf8").digest("hex"), TOKEN.slice(0, 8)],
    );
  });

  afterAll(async () => {
    await server?.close();
    await pool?.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
    await pool?.end();
  });

  async function notifications(): Promise<readonly NotificationRow[]> {
    const result = await pool.query<NotificationRow>(
      "SELECT venue_id, event_id, change_id, audience_role, title, body, severity FROM event_plan_notifications ORDER BY audience_role",
    );
    return result.rows;
  }

  /** The titles in one person's inbox, as GET /notifications lists them. */
  async function inbox(role: string): Promise<readonly string[]> {
    const user = { id: randomUUID(), email: `${role}@example.test`, name: `${role} user`, role, venueId: VENUE };
    const res = await server.inject({ method: "GET", url: "/notifications", headers: { authorization: `Bearer ${JSON.stringify(user)}` } });
    expect(res.statusCode, role).toBe(200);
    return (JSON.parse(res.body) as { data: readonly { title: string }[] }).data.map((note) => note.title);
  }

  it("tells the whole venue team when a supplier needs clarification, in the supplier's words", async () => {
    const res = await server.inject({
      method: "POST", url: `/supplier-share/${TOKEN}/acknowledge`,
      payload: {
        status: "needs_clarification",
        acknowledgedByName: "Sam",
        acknowledgedByEmail: "sam@example.test",
        note: "Which door do we load through?",
      },
    });
    expect(res.statusCode).toBe(201);

    const rows = await notifications();
    // The office that issues passes as well as the people running the day.
    expect(rows.map((row) => row.audience_role)).toEqual(["admin", "hallkeeper", "manager", "staff"]);
    for (const row of rows) {
      expect(row).toMatchObject({
        venue_id: VENUE, event_id: null, change_id: null,
        title: "Bloom & Co has a question", severity: "attention",
      });
      // The name is whatever the holder of the link typed: reported as given.
      expect(row.body).toBe("Flowers for the Grand Hall dinner. Name given on the link: Sam, sam@example.test. \"Which door do we load through?\"");
    }
    // Each of them finds it in their own inbox; a client does not.
    for (const role of ["admin", "manager", "staff", "hallkeeper"]) {
      expect(await inbox(role), role).toEqual(["Bloom & Co has a question"]);
    }
    expect(await inbox("client")).toEqual([]);
  });

  it("tells them quietly when a supplier acknowledges the handoff", async () => {
    const res = await server.inject({
      method: "POST", url: `/supplier-share/${TOKEN}/acknowledge`,
      payload: { status: "acknowledged", acknowledgedByName: "Sam" },
    });
    expect(res.statusCode).toBe(201);
    const rows = await notifications();
    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.title === "Bloom & Co has read their brief" && row.severity === "info")).toBe(true);
    expect(rows[0]?.body).toBe("Flowers for the Grand Hall dinner. Name given on the link: Sam. No note.");
  });

  // One reply sent twice, since its answer was lost on the way back (T-1050).
  const QUESTION = { status: "needs_clarification", acknowledgedByName: "Sam", note: "Which door do we load through?" } as const;

  function send(payload: Record<string, unknown> = QUESTION) {
    return server.inject({ method: "POST", url: `/supplier-share/${TOKEN}/acknowledge`, payload });
  }

  /** What the venue holds: its replies, the durable copies of them, and the notices raised. */
  async function held(): Promise<{ replies: number; copies: number; notices: number }> {
    const { rows } = await pool.query<{ replies: number; copies: number; notices: number }>(
      `SELECT (SELECT count(*)::int FROM supplier_acknowledgements) AS replies,
              (SELECT count(*)::int FROM general_audit_log WHERE action = 'supplier_pass.replied') AS copies,
              (SELECT count(*)::int FROM event_plan_notifications) AS notices`,
    );
    const [row] = rows;
    if (row === undefined) throw new Error("no counts");
    return row;
  }

  it("answers the same reply sent again with the one it has, and tells the venue once", async () => {
    const first = await send();
    const again = await send();
    expect([first.statusCode, again.statusCode]).toEqual([201, 201]);
    expect(again.json()).toEqual(first.json());
    expect([first.headers["idempotency-replay"], again.headers["idempotency-replay"]]).toEqual(["false", "true"]);
    expect(await held()).toEqual({ replies: 1, copies: 1, notices: 4 });
  });

  it("takes another question, another name and a change of mind as replies of their own", async () => {
    for (const payload of [
      QUESTION,
      { ...QUESTION, note: "And where do we park?" },
      { ...QUESTION, note: "And where do we park?", acknowledgedByName: "Alex" },
      { status: "acknowledged", acknowledgedByName: "Alex" },
      // The question asked first, asked again after all that: the venue hears it again.
      QUESTION,
    ]) {
      const res = await send(payload);
      expect([res.statusCode, res.headers["idempotency-replay"]]).toEqual([201, "false"]);
    }
    expect(await held()).toEqual({ replies: 5, copies: 5, notices: 20 });
  });

  it("tells the venue again of a question still open an hour later", async () => {
    await send();
    await pool.query("UPDATE supplier_acknowledgements SET created_at = now() - interval '59 minutes'");
    expect((await send()).headers["idempotency-replay"]).toBe("true");
    await pool.query("UPDATE supplier_acknowledgements SET created_at = now() - interval '61 minutes'");
    expect((await send()).headers["idempotency-replay"]).toBe("false");
    expect(await held()).toEqual({ replies: 2, copies: 2, notices: 8 });
  });

  /** Runs `meanwhile` while the pass is held by another transaction and `count` replies wait for it. */
  async function whileHeld<T>(count: number, start: () => Promise<T>, meanwhile: (blocker: Client) => Promise<unknown>): Promise<T> {
    const blocker = new Client({ connectionString: testUrl, options: `-c search_path=${fixtureSchema} -c lock_timeout=20000` });
    await blocker.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT 1 FROM supplier_coordination_packs WHERE id = $1 FOR UPDATE", [PACK]);
      const started = start();
      // Asked outside the blocker's transaction, which would go on seeing its first answer.
      await expect.poll(async () => {
        const { rows } = await pool.query<{ waiting: number }>(
          "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [fixtureSchema],
        );
        return rows[0]?.waiting;
      }, { timeout: 10_000 }).toBe(count);
      await meanwhile(blocker);
      await blocker.query("COMMIT");
      return await started;
    } finally {
      await blocker.end();
    }
  }

  it("keeps one of two that arrive at the same moment, and answers both with it", async () => {
    const both = await whileHeld(2, () => Promise.all([send(), send()]), () => Promise.resolve());
    expect(both.map((res) => res.statusCode)).toEqual([201, 201]);
    expect(both.map((res) => res.headers["idempotency-replay"]).sort()).toEqual(["false", "true"]);
    expect(both[1]?.json()).toEqual(both[0]?.json());
    expect(await held()).toEqual({ replies: 1, copies: 1, notices: 4 });
  });

  it("takes no reply to a pass withdrawn while it was on its way, and leaves the pass withdrawn", async () => {
    const res = await whileHeld(1, () => send(), (blocker) =>
      blocker.query("UPDATE supplier_coordination_packs SET status = 'revoked', revoked_at = now() WHERE id = $1", [PACK]));
    expect([res.statusCode, res.json()]).toEqual([404, { error: "The venue withdrew the brief that this link opened.", code: "SUPPLIER_LINK_WITHDRAWN" }]);
    expect(await held()).toEqual({ replies: 0, copies: 0, notices: 0 });
    const { rows } = await pool.query<{ status: string }>("SELECT status FROM supplier_coordination_packs WHERE id = $1", [PACK]);
    expect(rows).toEqual([{ status: "revoked" }]);
  });

  it("tells the venue of a reply when it is sent again, if the notice could not be written the first time, and then no more", async () => {
    // Longer than a notice holds, so what is looked for is the notice as it was written.
    const long = { ...QUESTION, note: `Which door? ${"We come with two vans. ".repeat(60)}`.trim() };
    await pool.query("ALTER TABLE event_plan_notifications RENAME TO event_plan_notifications_away");
    try {
      expect((await send(long)).statusCode).toBe(201);
    } finally {
      await pool.query("ALTER TABLE event_plan_notifications_away RENAME TO event_plan_notifications");
    }
    expect(await held()).toEqual({ replies: 1, copies: 1, notices: 0 });
    for (let time = 0; time < 2; time += 1) {
      const again = await send(long);
      expect([again.statusCode, again.headers["idempotency-replay"]]).toEqual([201, "true"]);
      expect(await held()).toEqual({ replies: 1, copies: 1, notices: 4 });
    }
  });

  it("tells the venue of the same words about each of two events, and of each only once", async () => {
    const db = drizzle(pool, { schema });
    const since = new Date(Date.now() - 60_000);
    const tell = (actionPath: string | null) => notifyVenueRoles(db, {
      venueId: VENUE, audienceRoles: ["staff"], title: "Bloom & Co has a question", body: "Flowers. \"Which door?\"",
      severity: "attention", actionPath, unlessToldSince: since,
    });
    const told: number[] = [];
    for (const path of ["/ops/events/one", "/ops/events/two", "/ops/events/one", "/ops/events/two", null, null]) told.push(await tell(path));
    expect(told).toEqual([1, 1, 0, 0, 1, 0]);
  });

  it("keeps the supplier's response when the notification cannot be written", async () => {
    await pool.query("ALTER TABLE event_plan_notifications RENAME TO event_plan_notifications_away");
    try {
      const res = await server.inject({
        method: "POST", url: `/supplier-share/${TOKEN}/acknowledge`,
        payload: { status: "needs_clarification", acknowledgedByName: "Sam", note: "Which door?" },
      });
      expect(res.statusCode).toBe(201);
      const saved = await pool.query<{ status: string }>("SELECT status FROM supplier_acknowledgements WHERE pack_id = $1", [PACK]);
      expect(saved.rows.map((row) => row.status)).toEqual(["needs_clarification"]);
      // The durable copy is written with the response, not with the notification.
      const kept = await pool.query("SELECT 1 FROM general_audit_log WHERE action = 'supplier_pass.replied' AND target_id = $1", [PACK]);
      expect(kept.rowCount).toBe(1);
    } finally {
      await pool.query("ALTER TABLE event_plan_notifications_away RENAME TO event_plan_notifications");
    }
  });
});
