import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { claimConfigRoutes } from "../routes/claim-config.js";
import { configurationRoutes } from "../routes/configurations.js";
import { publicConfigRoutes } from "../routes/public-configs.js";
import { quoteRoutes } from "../routes/quotes.js";
import { proposalRoutes } from "../routes/proposals.js";
import { hashClaimSecret } from "../services/configuration-claim-secrets.js";

// Opt-in, isolated PostgreSQL only. Never consult DATABASE_URL or load .env.
// This fixture exercises real row locks/rollback and the actual route handlers;
// it is deliberately not a full migration or foreign-key qualification suite.
const testUrl = process.env["VENVIEWER_ROUTE_TEST_DATABASE_URL"];
if (testUrl !== undefined) {
  const parsed = new URL(testUrl);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)
    || parsed.hostname !== "127.0.0.1" || parsed.port !== "55476"
    || parsed.pathname !== "/venviewer_route_atomicity_test"
    || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("Route atomicity tests require their explicit isolated loopback database");
  }
}

const CONFIG = "11111111-1111-4111-8111-111111111111";
const VENUE = "22222222-2222-4222-8222-222222222222";
const USER_A = "33333333-3333-4333-8333-333333333333";
const USER_B = "44444444-4444-4444-8444-444444444444";
const QUOTE = "55555555-5555-4555-8555-555555555555";
const PROPOSAL = "66666666-6666-4666-8666-666666666666";
/** The creating browser's claim secret for CONFIG (migration 0102). */
const CLAIM_SECRET = "fixture-claim-secret-0123456789abcdefghijklmno";

function headers(id = USER_A, platformRole: "none" | "admin" = "none"): { authorization: string } {
  return { authorization: `Bearer ${JSON.stringify({ id, email: "fixture@example.test", role: "staff", platformRole, venueId: VENUE })}` };
}

describe.skipIf(testUrl === undefined)("route atomicity on isolated PostgreSQL", () => {
  let pool: Pool;
  let server: FastifyInstance;
  const fixtureSchema = `route_atomicity_${randomUUID().replaceAll("-", "")}`;
  const tables: PgTable[] = [schema.configurations, schema.enquiries, schema.quotes,
    schema.quoteLineItems, schema.proposals, schema.proposalVersions,
    schema.configurationClaimSecrets, schema.eventConfigurationLinks, schema.handoffPacks];

  beforeAll(async () => {
    pool = new Pool({ connectionString: testUrl, application_name: fixtureSchema, max: 8,
      options: `-c search_path=${fixtureSchema}` });
    await pool.query(`CREATE SCHEMA "${fixtureSchema}"`);
    // Derive every selected column from the real Drizzle schema. Minimal defaults
    // support the routes under test; no production migrations or data are touched.
    for (const table of tables) {
      const config = getTableConfig(table);
      const columns = config.columns.map((column) => {
        let defaultSql = "";
        if (column.name === "id") defaultSql = " primary key default gen_random_uuid()";
        else if (column.name === "created_at" || column.name === "updated_at") defaultSql = " default now()";
        else if (column.name === "revision") defaultSql = " default 1";
        // As the real column: a layout is a draft until a review begins, and
        // the public writes read it to hold a plan in review.
        else if (column.name === "review_status") defaultSql = " not null default 'draft'";
        return `"${column.name}" ${column.getSQLType()}${defaultSql}`;
      });
      await pool.query(`CREATE TABLE "${config.name}" (${columns.join(", ")})`);
    }
    await pool.query("ALTER TABLE proposal_versions ADD UNIQUE (proposal_id, version)");
    const db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(claimConfigRoutes, { db, prefix: "/configurations" });
    await server.register(configurationRoutes, { db, prefix: "/configurations" });
    await server.register(publicConfigRoutes, { db, prefix: "/public" });
    await server.register(quoteRoutes, { db, prefix: "/quotes" });
    await server.register(proposalRoutes, { db, prefix: "/proposals" });
    await server.ready();
  });

  beforeEach(async () => {
    await pool.query("TRUNCATE configurations, enquiries, quotes, quote_line_items, proposals, proposal_versions, configuration_claim_secrets, event_configuration_links, handoff_packs");
    await pool.query("INSERT INTO configurations (id, venue_id, is_public_preview, visibility) VALUES ($1, $2, true, 'public')", [CONFIG, VENUE]);
    await pool.query("INSERT INTO configuration_claim_secrets (configuration_id, secret_hash) VALUES ($1, $2)", [CONFIG, hashClaimSecret(CLAIM_SECRET)]);
    await pool.query("INSERT INTO enquiries (configuration_id) VALUES ($1)", [CONFIG]);
    await pool.query("INSERT INTO quotes (id, venue_id, status, subtotal_minor, total_minor) VALUES ($1, $2, 'draft', 10000, 10000)", [QUOTE, VENUE]);
    await pool.query("INSERT INTO quote_line_items (quote_id, description, quantity, unit_amount_minor, line_total_minor, sort_order) VALUES ($1, 'Base', 1, 10000, 10000, 0)", [QUOTE]);
    await pool.query("INSERT INTO proposals (id, venue_id, title, status, current_version) VALUES ($1, $2, 'Fixture', 'draft', 0)", [PROPOSAL, VENUE]);
  });

  afterAll(async () => {
    if (server !== undefined) await server.close();
    if (pool !== undefined) {
      // Only the random schema created by this invocation is removed.
      await pool.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
      await pool.end();
    }
  });

  async function waitForBlockedQueries(count: number): Promise<void> {
    await expect.poll(async () => {
      const result = await pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
        [fixtureSchema],
      );
      return Number(result.rows[0]?.count);
    }, { timeout: 5000 }).toBe(count);
  }

  async function withBlocker(run: (client: PoolClient) => Promise<void>): Promise<void> {
    const client = await pool.connect();
    await client.query("BEGIN");
    try { await run(client); } finally { await client.query("ROLLBACK"); client.release(); }
  }

  it("lets exactly one of two concurrent claims with the secret win, and moves no enquiry", async () => {
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM configurations WHERE id = $1 FOR UPDATE", [CONFIG]);
      const responses = Promise.all([USER_A, USER_B].map((id) => server.inject({
        method: "POST", url: `/configurations/${CONFIG}/claim`, headers: headers(id), payload: { claimSecret: CLAIM_SECRET },
      })));
      await waitForBlockedQueries(2);
      await client.query("COMMIT");
      const completed = await responses;
      expect(completed.map((r) => r.statusCode).sort()).toEqual([200, 409]);
      const result = await pool.query<{ owner: string; enquiry_owner: string | null }>(
        "SELECT c.user_id AS owner, e.user_id AS enquiry_owner FROM configurations c JOIN enquiries e ON e.configuration_id = c.id WHERE c.id = $1", [CONFIG]);
      expect([USER_A, USER_B]).toContain(result.rows[0]?.owner);
      // A guest's enquiry was sent to the venue alone; a claim never hands it on.
      expect(result.rows[0]?.enquiry_owner).toBeNull();
      // The secret is spent.
      expect((await pool.query("SELECT 1 FROM configuration_claim_secrets WHERE configuration_id = $1", [CONFIG])).rowCount).toBe(0);
    });
  });

  it("rolls back ownership when spending the secret fails, and keeps the secret", async () => {
    await installFailure("configuration_claim_secrets", "DELETE");
    try {
      const response = await server.inject({ method: "POST", url: `/configurations/${CONFIG}/claim`, headers: headers(), payload: { claimSecret: CLAIM_SECRET } });
      expect(response.statusCode).toBe(500);
      const result = await pool.query<{ user_id: string | null; is_public_preview: boolean }>("SELECT user_id, is_public_preview FROM configurations WHERE id = $1", [CONFIG]);
      expect(result.rows[0]).toEqual({ user_id: null, is_public_preview: true });
      expect((await pool.query("SELECT 1 FROM configuration_claim_secrets WHERE configuration_id = $1", [CONFIG])).rowCount).toBe(1);
    } finally { await pool.query("DROP TRIGGER reject_write ON configuration_claim_secrets"); }
  });

  it("rejects a delayed anonymous thumbnail write once its preview is claimed", async () => {
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM configurations WHERE id = $1 FOR UPDATE", [CONFIG]);
      const response = server.inject({ method: "POST", url: `/public/configurations/${CONFIG}/thumbnail`, payload: { thumbnailUrl: "data:image/png;base64,iVBORw0KGgo=" } }).then((r) => r);
      await waitForBlockedQueries(1);
      await client.query("UPDATE configurations SET user_id = $1, is_public_preview = false, visibility = 'private' WHERE id = $2", [USER_A, CONFIG]);
      await client.query("COMMIT");
      expect((await response).statusCode).toBe(404);
      const result = await pool.query<{ thumbnail_url: string | null }>("SELECT thumbnail_url FROM configurations WHERE id = $1", [CONFIG]);
      expect(result.rows[0]?.thumbnail_url).toBeNull();
    });
  });

  it("keeps both keys when two layout metadata saves of different keys land at once", async () => {
    // Event details saving instructions while the planner records its gangway
    // review: each old handler read the same stored blob, and the later write
    // dropped the other's key. The merge now happens in the UPDATE itself, and
    // a key neither save names (the schema keeps unknown keys) survives both.
    await pool.query(`UPDATE configurations SET review_status = 'draft', metadata = '{"fixtureKept":"Kept","gangwayReview":{"items":[]}}'::jsonb WHERE id = $1`, [CONFIG]);
    const save = (metadata: Record<string, unknown> | null) => server.inject({
      method: "PATCH", url: `/configurations/${CONFIG}`, headers: headers(), payload: { metadata },
    }).then((r) => r);
    const stored = async (): Promise<{ metadata: unknown; kind: string | null }> => {
      const result = await pool.query<{ metadata: unknown; kind: string | null }>(
        "SELECT metadata, jsonb_typeof(metadata) AS kind FROM configurations WHERE id = $1", [CONFIG]);
      const row = result.rows[0];
      if (row === undefined) throw new Error("fixture layout missing");
      return row;
    };
    const review = { items: [] };
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM configurations WHERE id = $1 FOR UPDATE", [CONFIG]);
      const responses = Promise.all([
        // As Event details saves: with the (empty) instructions its sheet opened with (T-935).
        server.inject({
          method: "PATCH", url: `/configurations/${CONFIG}`, headers: headers(),
          payload: { metadata: { instructions: { specialInstructions: "Load in at 08:00" } }, instructionsBase: {} },
        }).then((r) => r),
        save({ gangwayReview: review }),
      ]);
      await waitForBlockedQueries(2);
      await client.query("COMMIT");
      expect((await responses).map((r) => r.statusCode)).toEqual([200, 200]);
    });
    const merged = await stored();
    expect(merged.kind).toBe("object");
    expect(merged.metadata).toMatchObject({
      fixtureKept: "Kept",
      gangwayReview: review,
      instructions: { specialInstructions: "Load in at 08:00" },
    });

    // A key cannot be nulled on its own: the schema refuses it, and nothing is written.
    expect((await save({ gangwayReview: null })).statusCode).toBe(400);
    expect((await stored()).metadata).toEqual(merged.metadata);

    // An explicit null clears the column to SQL NULL (pg reads a jsonb 'null'
    // as null too, so ask the database), and the next save starts from {}.
    expect((await save(null)).statusCode).toBe(200);
    const cleared = await pool.query<{ cleared: boolean }>("SELECT metadata IS NULL AS cleared FROM configurations WHERE id = $1", [CONFIG]);
    expect(cleared.rows[0]?.cleared).toBe(true);
    expect((await save({ fixtureAfter: "one" })).statusCode).toBe(200);
    expect(await stored()).toEqual({ metadata: { fixtureAfter: "one" }, kind: "object" });

    // A stored value that is not an object starts again from {} too, instead
    // of `||` wrapping it into an array.
    for (const odd of ["null", "[1]", "\"text\""]) {
      await pool.query("UPDATE configurations SET metadata = $2::jsonb WHERE id = $1", [CONFIG, odd]);
      expect((await save({ fixtureAfter: "two" })).statusCode).toBe(200);
      expect(await stored()).toEqual({ metadata: { fixtureAfter: "two" }, kind: "object" });
    }
  });

  it("keeps an event kind of null as an answer: a skip saved over a kind leaves the key, as null, beside the rest", async () => {
    // #253: an absent eventKind means the planner never asked, and null that the
    // person skipped. The schema takes null for eventKind alone, and the merge in
    // the UPDATE keeps the key with a JSON null, so the layout opens answered and
    // is never asked again (web lib/event-kind-record, shouldAskEventKind).
    await pool.query(`UPDATE configurations SET review_status = 'draft', metadata = '{"fixtureKept":"Kept"}'::jsonb WHERE id = $1`, [CONFIG]);
    const save = (metadata: Record<string, unknown>) => server.inject({
      method: "PATCH", url: `/configurations/${CONFIG}`, headers: headers(), payload: { metadata },
    }).then((r) => r);
    const stored = async (): Promise<{ metadata: unknown; held: boolean; kind: string | null }> => {
      const result = await pool.query<{ metadata: unknown; held: boolean; kind: string | null }>(
        "SELECT metadata, metadata ? 'eventKind' AS held, jsonb_typeof(metadata -> 'eventKind') AS kind FROM configurations WHERE id = $1", [CONFIG]);
      const row = result.rows[0];
      if (row === undefined) throw new Error("fixture layout missing");
      return row;
    };
    expect((await save({ eventKind: "wedding" })).statusCode).toBe(200);
    expect(await stored()).toEqual({ metadata: { fixtureKept: "Kept", eventKind: "wedding" }, held: true, kind: "string" });
    expect((await save({ eventKind: null })).statusCode).toBe(200);
    expect(await stored()).toEqual({ metadata: { fixtureKept: "Kept", eventKind: null }, held: true, kind: "null" });
  });

  function appendLine(amount: number): Promise<{ statusCode: number; body: string }> {
    return server.inject({ method: "POST", url: `/quotes/${QUOTE}/line-items`, headers: headers(), payload: { description: "Additional", quantity: 1, unitAmountMinor: amount } }).then((r) => r);
  }

  it("retains both concurrent quote additions in the exact stored total", async () => {
    await withBlocker(async (client) => {
      // Both old handlers read the same lines before their inserts block. With
      // the fix, the second handler instead waits for the quote-row lock.
      await client.query("LOCK TABLE quote_line_items IN SHARE MODE");
      const responses = Promise.all([appendLine(2000), appendLine(3000)]);
      await waitForBlockedQueries(2);
      await client.query("COMMIT");
      expect((await responses).map((r) => r.statusCode)).toEqual([201, 201]);
      const quote = await pool.query<{ total_minor: number }>("SELECT total_minor FROM quotes WHERE id = $1", [QUOTE]);
      const lines = await pool.query<{ line_total_minor: number; sort_order: number }>("SELECT line_total_minor, sort_order FROM quote_line_items WHERE quote_id = $1 ORDER BY sort_order", [QUOTE]);
      expect(quote.rows[0]?.total_minor).toBe(15000);
      expect(lines.rows.reduce((sum, line) => sum + line.line_total_minor, 0)).toBe(15000);
      expect(lines.rows.map((line) => line.sort_order)).toEqual([0, 1, 2]);
    });
  });

  it("rechecks quote editability after waiting for a concurrent issue", async () => {
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM quotes WHERE id = $1 FOR UPDATE", [QUOTE]);
      const response = appendLine(2000);
      await waitForBlockedQueries(1);
      await client.query("UPDATE quotes SET status = 'issued' WHERE id = $1", [QUOTE]);
      await client.query("COMMIT");
      expect((await response).statusCode).toBe(422);
      const result = await pool.query<{ count: string }>("SELECT count(*)::text AS count FROM quote_line_items WHERE quote_id = $1", [QUOTE]);
      expect(result.rows[0]?.count).toBe("1");
    });
  });

  it.each([
    { platformRole: "none", change: "issue", expectedStatus: 422 },
    { platformRole: "admin", change: "issue", expectedStatus: 200 },
    { platformRole: "none", change: "delete", expectedStatus: 404 },
    { platformRole: "admin", change: "delete", expectedStatus: 404 },
  ] as const)("guards delayed quote metadata after $change with platform role $platformRole", async ({ platformRole, change, expectedStatus }) => {
    await pool.query("UPDATE quotes SET name = 'Original', notes = 'Original notes', valid_until = '2026-09-30' WHERE id = $1", [QUOTE]);
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM quotes WHERE id = $1 FOR UPDATE", [QUOTE]);
      const response = server.inject({ method: "PATCH", url: `/quotes/${QUOTE}`, headers: headers(USER_A, platformRole),
        payload: { name: "Changed", notes: "Changed notes", validUntil: "2026-10-31" } }).then((r) => r);
      await waitForBlockedQueries(1);
      if (change === "issue") {
        await client.query("UPDATE quotes SET status = 'issued' WHERE id = $1", [QUOTE]);
      } else {
        await client.query("UPDATE quotes SET deleted_at = now() WHERE id = $1", [QUOTE]);
      }
      await client.query("COMMIT");
      expect((await response).statusCode).toBe(expectedStatus);
      const result = await pool.query<{ name: string; notes: string; valid_until: string }>(
        "SELECT name, notes, valid_until::text FROM quotes WHERE id = $1", [QUOTE]);
      expect(result.rows[0]).toEqual(expectedStatus === 200
        ? { name: "Changed", notes: "Changed notes", valid_until: "2026-10-31" }
        : { name: "Original", notes: "Original notes", valid_until: "2026-09-30" });
    });
  });

  it("does not move a quote from a status another move has already left", async () => {
    await pool.query("UPDATE quotes SET status = 'issued' WHERE id = $1", [QUOTE]);
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM quotes WHERE id = $1 FOR UPDATE", [QUOTE]);
      const response = server.inject({ method: "POST", url: `/quotes/${QUOTE}/transition`, headers: headers(),
        payload: { status: "expired" } }).then((r) => r);
      await waitForBlockedQueries(1);
      // The client accepted it meanwhile; expiring it now would overwrite that.
      await client.query("UPDATE quotes SET status = 'accepted' WHERE id = $1", [QUOTE]);
      await client.query("COMMIT");
      const answered = await response;
      expect(answered.statusCode).toBe(409);
      expect(JSON.parse(answered.body)).toMatchObject({ code: "QUOTE_STATUS_CHANGED" });
      const result = await pool.query<{ status: string }>("SELECT status FROM quotes WHERE id = $1", [QUOTE]);
      expect(result.rows[0]?.status).toBe("accepted");
    });
  });

  it("does not delete a draft quote that was issued while the delete waited", async () => {
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM quotes WHERE id = $1 FOR UPDATE", [QUOTE]);
      const response = server.inject({ method: "DELETE", url: `/quotes/${QUOTE}`, headers: headers() }).then((r) => r);
      await waitForBlockedQueries(1);
      await client.query("UPDATE quotes SET status = 'issued' WHERE id = $1", [QUOTE]);
      await client.query("COMMIT");
      const answered = await response;
      expect(answered.statusCode).toBe(422);
      expect(JSON.parse(answered.body)).toMatchObject({ code: "QUOTE_ISSUED_LOCKED" });
      const result = await pool.query<{ status: string; deleted: boolean }>(
        "SELECT status, deleted_at IS NOT NULL AS deleted FROM quotes WHERE id = $1", [QUOTE]);
      expect(result.rows[0]).toEqual({ status: "issued", deleted: false });
    });
  });

  function createVersion(basedOn?: string): Promise<{ statusCode: number; body: string }> {
    const query = basedOn === undefined ? "" : `?basedOn=${encodeURIComponent(basedOn)}`;
    return server.inject({ method: "POST", url: `/proposals/${PROPOSAL}/versions${query}`, headers: headers(), payload: {
      schemaVersion: "venviewer.proposal-version.v1", title: "Fixture", clientMessage: null,
      configurationId: null, layoutRevision: null, capacityNote: null, quote: null,
    } }).then((r) => r);
  }

  async function installFailure(table: "configuration_claim_secrets" | "proposal_versions", operation: "INSERT" | "DELETE"): Promise<void> {
    await pool.query("CREATE OR REPLACE FUNCTION reject_fixture_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'injected fixture write failure'; END $$");
    await pool.query(`CREATE TRIGGER reject_write BEFORE ${operation} ON ${table} FOR EACH ROW EXECUTE FUNCTION reject_fixture_write()`);
  }

  it("keeps the previous version readable when the next snapshot insert fails", async () => {
    expect((await createVersion()).statusCode).toBe(201);
    await installFailure("proposal_versions", "INSERT");
    try {
      expect((await createVersion()).statusCode).toBe(500);
      const result = await pool.query<{ current_version: number }>("SELECT current_version FROM proposals WHERE id = $1", [PROPOSAL]);
      expect(result.rows[0]?.current_version).toBe(1);
      const latest = await server.inject({ method: "GET", url: `/proposals/${PROPOSAL}/versions/latest`, headers: headers() });
      expect(latest.statusCode).toBe(200);
    } finally { await pool.query("DROP TRIGGER reject_write ON proposal_versions"); }
  });

  it("refuses a version written from one another has since followed, keeping the colleague's", async () => {
    expect((await createVersion("0")).statusCode).toBe(201);
    const late = await createVersion("0");
    expect(late.statusCode).toBe(409);
    expect(JSON.parse(late.body)).toMatchObject({ code: "PROPOSAL_VERSION_CHANGED" });
    const result = await pool.query<{ version: number }>("SELECT version FROM proposal_versions WHERE proposal_id = $1 ORDER BY version", [PROPOSAL]);
    expect(result.rows.map((row) => row.version)).toEqual([1]);
    expect((await createVersion("1")).statusCode).toBe(201);
  });

  it("saves exactly one of two versions written from the same one at once", async () => {
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM proposals WHERE id = $1 FOR UPDATE", [PROPOSAL]);
      const responses = Promise.all([createVersion("0"), createVersion("0")]);
      await waitForBlockedQueries(2);
      await client.query("COMMIT");
      expect((await responses).map((r) => r.statusCode).sort()).toEqual([201, 409]);
      const result = await pool.query<{ current_version: number }>("SELECT current_version FROM proposals WHERE id = $1", [PROPOSAL]);
      expect(result.rows[0]?.current_version).toBe(1);
    });
  });

  // A version naming its quote is written from the quote row and its lines as
  // stored (routes/proposals.ts storedQuoteSnapshot), the row held FOR SHARE
  // so a line added at that moment is in both the lines and the totals.
  function createVersionWithQuote(): Promise<{ statusCode: number; body: string }> {
    return server.inject({ method: "POST", url: `/proposals/${PROPOSAL}/versions`, headers: headers(), payload: {
      schemaVersion: "venviewer.proposal-version.v1", title: "Fixture", clientMessage: null,
      configurationId: null, layoutRevision: null, capacityNote: null,
      quote: { quoteId: QUOTE, currency: "GBP", lineItems: [{ description: "Base", quantity: 1, unitAmountMinor: 10000, lineTotalMinor: 10000 }],
        subtotalMinor: 10000, totalMinor: 10000 },
    } }).then((r) => r);
  }
  async function appendLineAndTotals(client: PoolClient): Promise<void> {
    await client.query("INSERT INTO quote_line_items (quote_id, description, quantity, unit_amount_minor, line_total_minor, sort_order) VALUES ($1, 'Additional', 1, 2000, 2000, 1)", [QUOTE]);
    await client.query("UPDATE quotes SET subtotal_minor = 12000, total_minor = 12000 WHERE id = $1", [QUOTE]);
  }
  async function storedVersionQuote(): Promise<unknown> {
    const result = await pool.query<{ quote: unknown }>("SELECT payload->'quote' AS quote FROM proposal_versions WHERE proposal_id = $1", [PROPOSAL]);
    return result.rows.map((row) => row.quote);
  }
  const APPENDED_QUOTE = {
    quoteId: QUOTE, currency: "GBP", subtotalMinor: 12000, totalMinor: 12000,
    lineItems: [
      { description: "Base", quantity: 1, unitAmountMinor: 10000, lineTotalMinor: 10000 },
      { description: "Additional", quantity: 1, unitAmountMinor: 2000, lineTotalMinor: 2000 },
    ],
  };

  it("waits for a line being added to the version's quote, and keeps both the line and the new totals", async () => {
    await pool.query("UPDATE quotes SET proposal_id = $1, currency = 'GBP' WHERE id = $2", [PROPOSAL, QUOTE]);
    await withBlocker(async (client) => {
      // As POST /quotes/:id/line-items does: the quote row, then a line and the totals.
      await client.query("SELECT id FROM quotes WHERE id = $1 FOR UPDATE", [QUOTE]);
      await appendLineAndTotals(client);
      const response = createVersionWithQuote();
      await waitForBlockedQueries(1);
      await client.query("COMMIT");
      const answered = await response;
      expect(answered.statusCode, answered.body).toBe(201);
      expect(await storedVersionQuote()).toEqual([APPENDED_QUOTE]);
    });
  });

  // The harm the lock prevents: the quote row read before a line is committed
  // and its lines read after. The line table is held here only to place that
  // commit between the two reads; without the row lock the totals are the old
  // ones, the lines the new ones, and the save is refused for a quote that was
  // never wrong.
  it("never reads a version's quote totals before a line commits and its lines after", async () => {
    await pool.query("UPDATE quotes SET proposal_id = $1, currency = 'GBP' WHERE id = $2", [PROPOSAL, QUOTE]);
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM quotes WHERE id = $1 FOR UPDATE", [QUOTE]);
      await client.query("LOCK TABLE quote_line_items IN ACCESS EXCLUSIVE MODE");
      await appendLineAndTotals(client);
      const response = createVersionWithQuote();
      await waitForBlockedQueries(1);
      await client.query("COMMIT");
      const answered = await response;
      expect(answered.statusCode, answered.body).toBe(201);
      expect(await storedVersionQuote()).toEqual([APPENDED_QUOTE]);
    });
  });

  it.each(["", "one", "-1", "1.5", "1e3", "9999999999"])("refuses a version basis of %j before anything is kept", async (basedOn) => {
    const response = await createVersion(basedOn);
    expect(response.statusCode).toBe(400);
    const result = await pool.query<{ current_version: number }>("SELECT current_version FROM proposals WHERE id = $1", [PROPOSAL]);
    expect(result.rows[0]?.current_version).toBe(0);
  });

  it("allocates distinct concurrent versions and leaves an existing snapshot at the head", async () => {
    expect((await Promise.all([createVersion(), createVersion()])).map((r) => r.statusCode)).toEqual([201, 201]);
    const result = await pool.query<{ version: number }>("SELECT version FROM proposal_versions WHERE proposal_id = $1 ORDER BY version", [PROPOSAL]);
    expect(result.rows.map((row) => row.version)).toEqual([1, 2]);
    const latest = await server.inject({ method: "GET", url: `/proposals/${PROPOSAL}/versions/latest`, headers: headers() });
    expect(latest.statusCode).toBe(200);
  });

  it("rechecks proposal editability after a concurrent send freezes its content", async () => {
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM proposals WHERE id = $1 FOR UPDATE", [PROPOSAL]);
      const response = createVersion();
      await waitForBlockedQueries(1);
      await client.query("UPDATE proposals SET status = 'sent' WHERE id = $1", [PROPOSAL]);
      await client.query("COMMIT");
      expect((await response).statusCode).toBe(422);
      const result = await pool.query<{ current_version: number }>("SELECT current_version FROM proposals WHERE id = $1", [PROPOSAL]);
      expect(result.rows[0]?.current_version).toBe(0);
    });
  });

  it("does not publish a prepared snapshot after its linked configuration changes", async () => {
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM proposals WHERE id = $1 FOR UPDATE", [PROPOSAL]);
      const response = createVersion();
      await waitForBlockedQueries(1);
      await client.query("UPDATE proposals SET configuration_id = $1 WHERE id = $2", [CONFIG, PROPOSAL]);
      await client.query("COMMIT");
      expect((await response).statusCode).toBe(409);
      const result = await pool.query<{ current_version: number }>("SELECT current_version FROM proposals WHERE id = $1", [PROPOSAL]);
      expect(result.rows[0]?.current_version).toBe(0);
    });
  });

  it("does not publish a prepared version after the proposal's enquiry changes", async () => {
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM proposals WHERE id = $1 FOR UPDATE", [PROPOSAL]);
      const response = createVersion();
      await waitForBlockedQueries(1);
      await client.query("UPDATE proposals SET enquiry_id = $1 WHERE id = $2", [randomUUID(), PROPOSAL]);
      await client.query("COMMIT");
      expect((await response).statusCode).toBe(409);
      const result = await pool.query<{ current_version: number }>("SELECT current_version FROM proposals WHERE id = $1", [PROPOSAL]);
      expect(result.rows[0]?.current_version).toBe(0);
    });
  });

  it("does not publish a prepared version after the proposal's deal changes", async () => {
    await withBlocker(async (client) => {
      await client.query("SELECT id FROM proposals WHERE id = $1 FOR UPDATE", [PROPOSAL]);
      const response = createVersion();
      await waitForBlockedQueries(1);
      // The facts were read from the deal it had; another deal's are not them.
      await client.query("UPDATE proposals SET opportunity_id = $1 WHERE id = $2", [randomUUID(), PROPOSAL]);
      await client.query("COMMIT");
      expect((await response).statusCode).toBe(409);
      const result = await pool.query<{ current_version: number }>("SELECT current_version FROM proposals WHERE id = $1", [PROPOSAL]);
      expect(result.rows[0]?.current_version).toBe(0);
    });
  });
});
