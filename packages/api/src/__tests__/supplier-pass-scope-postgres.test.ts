import Fastify, { type FastifyInstance } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { Client, Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { supplierCoordinationRoutes, supplierShareRoutes } from "../routes/supplier-coordination.js";

// ---------------------------------------------------------------------------
// Supplier passes: the cross-scope gate (A Door for Everyone Outside, stage 1).
//
// A pass for one supplier or one event can never read another's data. The
// release is gated on this file: every pass here is issued through the real
// routes, and every read is checked for strings that belong to another
// supplier, another event or another venue. It also holds the rest of the
// stage-1 contract: staff issue and withdraw, hallkeepers only read, every
// pass stops working on a date (older passes without one are read as seven
// days after their event), one live link per pass, a fresh pass replaces only
// the same supplier's pass on the same event, and what a supplier
// acknowledged survives withdrawal and replacement.
//
// Opt-in, isolated PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const testUrl = process.env["VENVIEWER_ROUTE_TEST_DATABASE_URL"];
if (testUrl !== undefined) {
  const parsed = new URL(testUrl);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)
    || parsed.hostname !== "127.0.0.1" || parsed.port !== "55476"
    || parsed.pathname !== "/venviewer_route_atomicity_test"
    || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("Supplier pass scope tests require their explicit isolated loopback database");
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;

const VENUE_A = "a1111111-1111-4111-8111-111111111111";
const VENUE_B = "b2222222-2222-4222-8222-222222222222";
const STAFF_A = "a1111111-1111-4111-8111-1111111111a1";
const HALLKEEPER_A = "a1111111-1111-4111-8111-1111111111a2";
const STAFF_B = "b2222222-2222-4222-8222-2222222222b1";

const EVENT_A1 = "a1111111-1111-4111-8111-1111111111e1";
const EVENT_A2 = "a1111111-1111-4111-8111-1111111111e2";
const EVENT_A_UNDATED = "a1111111-1111-4111-8111-1111111111e3";
const EVENT_A_PAST = "a1111111-1111-4111-8111-1111111111e4";
const EVENT_B1 = "b2222222-2222-4222-8222-2222222222e1";

const SPACE_A = "a1111111-1111-4111-8111-1111111111f1";
const SPACE_B = "b2222222-2222-4222-8222-2222222222f1";
const CONFIG_A = "a1111111-1111-4111-8111-1111111111c1";
const CONFIG_B = "b2222222-2222-4222-8222-2222222222c1";

const HANDOFF_A1 = "a1111111-1111-4111-8111-111111111d01";
const HANDOFF_A2 = "a1111111-1111-4111-8111-111111111d02";
const HANDOFF_A_UNDATED = "a1111111-1111-4111-8111-111111111d03";
const HANDOFF_A_PAST = "a1111111-1111-4111-8111-111111111d04";
const HANDOFF_B1 = "b2222222-2222-4222-8222-222222222d01";

const FLORIST = "a1111111-1111-4111-8111-111111111501";
const BAND = "a1111111-1111-4111-8111-111111111502";
const SUPPLIER_B = "b2222222-2222-4222-8222-222222222501";

const INS_A1_FLORIST = "a1111111-1111-4111-8111-111111111601";
const INS_A1_BAND = "a1111111-1111-4111-8111-111111111602";
const INS_A1_NOTE = "a1111111-1111-4111-8111-111111111603";
const INS_A2_FLORIST = "a1111111-1111-4111-8111-111111111604";
const INS_A_UNDATED = "a1111111-1111-4111-8111-111111111605";
const INS_B1 = "b2222222-2222-4222-8222-222222222601";

// Words that belong to exactly one supplier, event or venue. A read through
// any other pass must never contain them.
const WORDS = {
  floristA1: "Table centrepieces in Grand Hall",
  noteA1: "Load-in access notes for Glassford Street",
  bandA1: "Band load-in by the Saloon stair",
  floristA2: "Ceremony arch for the second wedding",
  venueB: "Riverside rooftop private brief",
  bandName: "The Ceilidh Collective",
  supplierBName: "Harbour Lights Ltd",
  venueBName: "Riverside Assembly Rooms",
} as const;

function headers(userId: string, venueId: string, role: string): { authorization: string } {
  return { authorization: `Bearer ${JSON.stringify({ id: userId, email: `${role}@example.test`, name: "Fixture User", role, platformRole: "none", venueId })}` };
}
const staffA = headers(STAFF_A, VENUE_A, "staff");
const hallkeeperA = headers(HALLKEEPER_A, VENUE_A, "hallkeeper");
const staffB = headers(STAFF_B, VENUE_B, "staff");

/** A column's literal Drizzle default as SQL, so route inserts that rely on
 *  one (status, kind, safe status) read as production stores them. */
function literalDefault(value: unknown, sqlType: string): string | null {
  if (typeof value === "string") return `'${value.replaceAll("'", "''")}'`;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (Array.isArray(value) || (typeof value === "object" && value !== null && !("queryChunks" in value))) {
    return `'${JSON.stringify(value).replaceAll("'", "''")}'::${sqlType}`;
  }
  return null;
}

describe.skipIf(testUrl === undefined)("supplier passes never read across scope, on isolated PostgreSQL", () => {
  let pool: Pool;
  let server: FastifyInstance;
  const fixtureSchema = `supplier_pass_scope_${randomUUID().replaceAll("-", "")}`;
  const tables: PgTable[] = [
    schema.venues, schema.users, schema.events, schema.spaces, schema.bookings, schema.configurations,
    schema.handoffPacks, schema.snapshotDiffs, schema.suppliers, schema.supplierInstructions,
    schema.supplierCoordinationPacks, schema.supplierCoordinationPackItems, schema.supplierCoordinationShareTokens,
    schema.supplierAcknowledgements, schema.eventPlanNotifications, schema.generalAuditLog,
    schema.eventPhases, schema.bookingSupplierArrivals, schema.configurationSheetSnapshots,
  ];

  let eventA1Ends: Date;

  beforeAll(async () => {
    pool = new Pool({ connectionString: testUrl, application_name: fixtureSchema, max: 4, options: `-c search_path=${fixtureSchema}` });
    await pool.query(`CREATE SCHEMA "${fixtureSchema}"`);
    for (const table of tables) {
      const config = getTableConfig(table);
      const columns = config.columns.map((column) => {
        const sqlType = column.getSQLType();
        let defaultSql = "";
        if (column.name === "id") defaultSql = " primary key default gen_random_uuid()";
        else if (column.name === "created_at" || column.name === "updated_at" || column.name === "compiled_at") defaultSql = " default now()";
        else if (column.hasDefault) {
          const literal = literalDefault(column.default, sqlType);
          if (literal !== null) defaultSql = ` default ${literal}`;
        }
        return `"${column.name}" ${sqlType}${defaultSql}`;
      });
      await pool.query(`CREATE TABLE "${config.name}" (${columns.join(", ")})`);
    }
    const db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(supplierCoordinationRoutes, { db, prefix: "/supplier-coordination" });
    await server.register(supplierShareRoutes, { db, prefix: "/supplier-share" });
    await server.ready();
  }, 120_000);

  beforeEach(async () => {
    await pool.query(`TRUNCATE ${tables.map((table) => `"${getTableConfig(table).name}"`).join(", ")}`);
    const now = Date.now();
    const a1Starts = new Date(now + 10 * DAY_MS);
    eventA1Ends = new Date(a1Starts.getTime() + 6 * 60 * 60 * 1000);

    await pool.query(`INSERT INTO venues (id, name, slug, address, timezone) VALUES
      ($1, 'Trades Hall Glasgow', 'trades-hall-glasgow', '85 Glassford Street, Glasgow G1 1UH', 'Europe/London'),
      ($2, $3, 'riverside', '1 Quay Road', 'Europe/London')`, [VENUE_A, VENUE_B, WORDS.venueBName]);
    await pool.query(`INSERT INTO users (id, email, name, display_name, phone) VALUES
      ($1, 'kerry@example.test', 'Kerry Mackay', NULL, '0141 496 0100'),
      ($2, 'hamish@example.test', 'Hamish Reid', NULL, NULL),
      ($3, 'rory@example.test', 'Rory Bell', NULL, '0131 496 0199')`, [STAFF_A, HALLKEEPER_A, STAFF_B]);
    await pool.query(`INSERT INTO spaces (id, venue_id, name, slug) VALUES
      ($1, $2, 'Grand Hall', 'grand-hall'), ($3, $4, 'Rooftop', 'rooftop')`, [SPACE_A, VENUE_A, SPACE_B, VENUE_B]);
    await pool.query(`INSERT INTO events (id, venue_id, name, starts_at, ends_at) VALUES
      ($1, $6, 'Crawford wedding', $7, $8),
      ($2, $6, 'Second wedding', $9, NULL),
      ($3, $6, 'Undated dinner', NULL, NULL),
      ($4, $6, 'Last month''s dinner', NULL, NULL),
      ($5, $10, 'Rooftop launch', $7, $8)`,
    [EVENT_A1, EVENT_A2, EVENT_A_UNDATED, EVENT_A_PAST, EVENT_B1, VENUE_A,
      // The event row's own times drift from the Diary; the booking wins.
      new Date(now + 9 * DAY_MS), new Date(now + 9 * DAY_MS + 3600_000), new Date(now + 12 * DAY_MS), VENUE_B]);
    await pool.query(`INSERT INTO bookings (venue_id, space_id, event_id, kind, status, title, starts_at, ends_at) VALUES
      ($1, $2, $3, 'ink', 'active', 'Crawford wedding', $4, $5),
      ($1, $2, $6, 'ink', 'active', 'Last month''s dinner', $7, $8),
      ($1, $2, $3, 'hold', 'released', 'Released hold', $9, $10)`,
    [VENUE_A, SPACE_A, EVENT_A1, a1Starts, eventA1Ends, EVENT_A_PAST,
      new Date(now - 11 * DAY_MS), new Date(now - 10 * DAY_MS),
      new Date(now + 40 * DAY_MS), new Date(now + 41 * DAY_MS)]);
    await pool.query(`INSERT INTO configurations (id, venue_id, deleted_at) VALUES ($1, $2, NULL), ($3, $4, NULL)`,
      [CONFIG_A, VENUE_A, CONFIG_B, VENUE_B]);
    const compiled = new Date(now - 3600_000);
    await pool.query(`INSERT INTO handoff_packs (id, event_id, config_id, snapshot_hash, version, status, source_label, summary, compiled_at) VALUES
      ($1, $2, $6, $8, 1, 'compiled', 'Approved snapshot v1', 'Handoff', $9),
      ($3, $4, $6, $8, 1, 'compiled', 'Approved snapshot v1', 'Handoff', $9),
      ($5, $10, $6, $8, 1, 'compiled', 'Approved snapshot v1', 'Handoff', $9),
      ($11, $12, $6, $8, 1, 'compiled', 'Approved snapshot v1', 'Handoff', $9),
      ($13, $14, $7, $8, 1, 'compiled', 'Approved snapshot v1', 'Handoff', $9)`,
    [HANDOFF_A1, EVENT_A1, HANDOFF_A2, EVENT_A2, HANDOFF_A_UNDATED, CONFIG_A, CONFIG_B, "a".repeat(64), compiled,
      EVENT_A_UNDATED, HANDOFF_A_PAST, EVENT_A_PAST, HANDOFF_B1, EVENT_B1]);
    await pool.query(`INSERT INTO suppliers (id, venue_id, name, category, contact_name, email, phone) VALUES
      ($1, $4, 'Bloom & Co', 'florist', 'Sam', 'sam@bloom.example', '07700 900001'),
      ($2, $4, $5, 'music', 'Ali', 'ali@ceilidh.example', NULL),
      ($3, $6, $7, 'lighting', 'Jo', 'jo@harbour.example', NULL)`,
    [FLORIST, BAND, SUPPLIER_B, VENUE_A, WORDS.bandName, VENUE_B, WORDS.supplierBName]);
    await pool.query(`INSERT INTO supplier_instructions (id, handoff_pack_id, supplier_id, category, title, detail, arrival_window, sort_order) VALUES
      ($1, $7, $10, 'florist', $13, 'Twelve low arrangements, LED candles only.', '07:00-08:00', 0),
      ($2, $7, $11, 'music', $14, 'Use the service lift; no load-in through the front door.', '15:00-15:30', 1),
      ($3, $7, NULL, 'logistics', $15, 'Unload at the side door and clear the pavement by 08:30.', NULL, 2),
      ($4, $8, $10, 'florist', $16, 'Arch at the head of the aisle.', '10:00-11:00', 0),
      ($5, $9, NULL, 'operations', 'Undated note', 'Confirm the date with the venue.', NULL, 0),
      ($6, $12, $17, 'lighting', $18, 'Rooftop uplighters.', '12:00-13:00', 0)`,
    [INS_A1_FLORIST, INS_A1_BAND, INS_A1_NOTE, INS_A2_FLORIST, INS_A_UNDATED, INS_B1,
      HANDOFF_A1, HANDOFF_A2, HANDOFF_A_UNDATED, FLORIST, BAND, HANDOFF_B1,
      WORDS.floristA1, WORDS.bandA1, WORDS.noteA1, WORDS.floristA2, SUPPLIER_B, WORDS.venueB]);
  }, 60_000);

  afterAll(async () => {
    if (server !== undefined) await server.close();
    if (pool !== undefined) {
      await pool.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
      await pool.end();
    }
  });

  interface IssuedPass { readonly packId: string; readonly token: string }

  async function issuePass(
    who: { authorization: string },
    handoffPackId: string,
    instructionIds: readonly string[],
    title: string,
    link: Record<string, unknown> = {},
  ): Promise<IssuedPass> {
    const created = await server.inject({
      method: "POST", url: "/supplier-coordination/packs", headers: who,
      payload: { handoffPackId, supplierInstructionIds: instructionIds, title },
    });
    expect(created.statusCode, created.body).toBe(201);
    const packId = created.json<{ data: { pack: { id: string } } }>().data.pack.id;
    const issued = await server.inject({
      method: "POST", url: `/supplier-coordination/packs/${packId}/share-token`, headers: who, payload: link,
    });
    expect(issued.statusCode, issued.body).toBe(201);
    return { packId, token: issued.json<{ data: { token: string } }>().data.token };
  }

  async function openPass(token: string): Promise<{ status: number; text: string; json: unknown }> {
    const res = await server.inject({ method: "GET", url: `/supplier-share/${token}` });
    return { status: res.statusCode, text: res.body, json: res.statusCode === 200 ? res.json() : null };
  }

  async function ackCount(packId: string): Promise<number> {
    const result = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM supplier_acknowledgements WHERE pack_id = $1", [packId]);
    return result.rows[0]?.n ?? 0;
  }

  it("shows each pass its own supplier's part of its own event, and nothing of anyone else's", async () => {
    const florist = await issuePass(staffA, HANDOFF_A1, [INS_A1_FLORIST, INS_A1_NOTE], "Bloom & Co");
    const band = await issuePass(staffA, HANDOFF_A1, [INS_A1_BAND], WORDS.bandName);
    const floristA2 = await issuePass(staffA, HANDOFF_A2, [INS_A2_FLORIST], "Bloom & Co");
    const venueB = await issuePass(staffB, HANDOFF_B1, [INS_B1], WORDS.supplierBName);

    const cases: readonly { pass: IssuedPass; own: readonly string[]; foreign: readonly string[] }[] = [
      { pass: florist, own: [WORDS.floristA1, WORDS.noteA1], foreign: [WORDS.bandA1, WORDS.bandName, WORDS.floristA2, WORDS.venueB, WORDS.supplierBName, WORDS.venueBName] },
      { pass: band, own: [WORDS.bandA1], foreign: [WORDS.floristA1, WORDS.noteA1, WORDS.floristA2, WORDS.venueB, WORDS.supplierBName, WORDS.venueBName, "Bloom & Co"] },
      { pass: floristA2, own: [WORDS.floristA2], foreign: [WORDS.floristA1, WORDS.noteA1, WORDS.bandA1, WORDS.bandName, WORDS.venueB, WORDS.supplierBName] },
      { pass: venueB, own: [WORDS.venueB], foreign: [WORDS.floristA1, WORDS.noteA1, WORDS.bandA1, WORDS.floristA2, WORDS.bandName, "Bloom & Co", "Trades Hall", "Kerry Mackay"] },
    ];
    const allTokens = [florist, band, floristA2, venueB].map((pass) => pass.token);
    for (const { pass, own, foreign } of cases) {
      const page = await openPass(pass.token);
      expect(page.status).toBe(200);
      for (const word of own) expect(page.text).toContain(word);
      for (const word of foreign) expect(page.text, `${pass.packId} leaked "${word}"`).not.toContain(word);
      // No link, nor its hash, ever travels in a page.
      for (const token of allTokens) {
        expect(page.text).not.toContain(token);
        expect(page.text).not.toContain(createHash("sha256").update(token, "utf8").digest("hex"));
      }
    }
  });

  it("files an acknowledgement on the pass it came through, and on no other", async () => {
    const florist = await issuePass(staffA, HANDOFF_A1, [INS_A1_FLORIST], "Bloom & Co");
    const band = await issuePass(staffA, HANDOFF_A1, [INS_A1_BAND], WORDS.bandName);
    const venueB = await issuePass(staffB, HANDOFF_B1, [INS_B1], WORDS.supplierBName);

    const ack = await server.inject({
      method: "POST", url: `/supplier-share/${florist.token}/acknowledge`,
      payload: { status: "acknowledged", acknowledgedByName: "Sam" },
    });
    expect(ack.statusCode).toBe(201);
    expect(await ackCount(florist.packId)).toBe(1);
    expect(await ackCount(band.packId)).toBe(0);
    expect(await ackCount(venueB.packId)).toBe(0);

    const bandPage = await openPass(band.token);
    expect(bandPage.text).not.toContain("\"acknowledgedByName\":\"Sam\"");
    // The venue hears it, and only the venue the pass belongs to.
    const notified = await pool.query<{ venue_id: string }>("SELECT DISTINCT venue_id FROM event_plan_notifications");
    expect(notified.rows.map((row) => row.venue_id)).toEqual([VENUE_A]);
  });

  it("refuses another venue's staff every read and every action on a pass", async () => {
    const florist = await issuePass(staffA, HANDOFF_A1, [INS_A1_FLORIST], "Bloom & Co");

    const attempts = [
      await server.inject({ method: "GET", url: `/supplier-coordination/events/${EVENT_A1}/passes`, headers: staffB }),
      await server.inject({ method: "POST", url: `/supplier-coordination/packs/${florist.packId}/share-token`, headers: staffB, payload: {} }),
      await server.inject({ method: "POST", url: `/supplier-coordination/packs/${florist.packId}/revoke`, headers: staffB, payload: {} }),
      await server.inject({
        method: "POST", url: "/supplier-coordination/packs", headers: staffB,
        payload: { handoffPackId: HANDOFF_A1, supplierInstructionIds: [INS_A1_FLORIST], title: "Bloom & Co" },
      }),
    ];
    expect(attempts.map((res) => res.statusCode)).toEqual([403, 403, 403, 403]);
    for (const res of attempts) expect(res.body).not.toContain(WORDS.floristA1);

    // A fresh pass in venue B cannot name venue A's pass as the one it replaces.
    const venueBPass = await server.inject({
      method: "POST", url: "/supplier-coordination/packs", headers: staffB,
      payload: { handoffPackId: HANDOFF_B1, supplierInstructionIds: [INS_B1], title: "Bloom & Co" },
    });
    const venueBPackId = venueBPass.json<{ data: { pack: { id: string } } }>().data.pack.id;
    const replace = await server.inject({
      method: "POST", url: `/supplier-coordination/packs/${venueBPackId}/share-token`, headers: staffB,
      payload: { supersedesPackId: florist.packId },
    });
    expect(replace.statusCode).toBe(422);

    expect((await openPass(florist.token)).status).toBe(200);
    const audit = await pool.query("SELECT 1 FROM general_audit_log WHERE action = 'supplier_pass.withdrawn'");
    expect(audit.rowCount).toBe(0);
  });

  it("lets a hallkeeper read the event's passes but issue and withdraw none", async () => {
    const florist = await issuePass(staffA, HANDOFF_A1, [INS_A1_FLORIST], "Bloom & Co");
    const board = await server.inject({ method: "GET", url: `/supplier-coordination/events/${EVENT_A1}/passes`, headers: hallkeeperA });
    expect(board.statusCode).toBe(200);
    const data = board.json<{ data: { canIssue: boolean; issuer: unknown; passes: { id: string }[] } }>().data;
    expect(data.canIssue).toBe(false);
    expect(data.issuer).toBeNull();
    expect(data.passes.map((pass) => pass.id)).toEqual([florist.packId]);

    const revoke = await server.inject({ method: "POST", url: `/supplier-coordination/packs/${florist.packId}/revoke`, headers: hallkeeperA, payload: {} });
    const create = await server.inject({
      method: "POST", url: "/supplier-coordination/packs", headers: hallkeeperA,
      payload: { handoffPackId: HANDOFF_A1, supplierInstructionIds: [INS_A1_BAND], title: WORDS.bandName },
    });
    expect([revoke.statusCode, create.statusCode]).toEqual([403, 403]);
    expect((await openPass(florist.token)).status).toBe(200);
  });

  it("builds the staff board from this event and this venue only", async () => {
    await issuePass(staffA, HANDOFF_A1, [INS_A1_FLORIST], "Bloom & Co");
    await issuePass(staffA, HANDOFF_A2, [INS_A2_FLORIST], "Bloom & Co");
    await issuePass(staffB, HANDOFF_B1, [INS_B1], WORDS.supplierBName);

    const res = await server.inject({ method: "GET", url: `/supplier-coordination/events/${EVENT_A1}/passes`, headers: staffA });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(WORDS.floristA2);
    expect(res.body).not.toContain(WORDS.venueB);
    expect(res.body).not.toContain(WORDS.supplierBName);
    const board = res.json<{ data: {
      canIssue: boolean;
      issuer: { name: string; phone: string | null } | null;
      rooms: string[];
      eventLastMomentAt: string | null;
      defaultExpiresAt: string | null;
      handoff: { id: string } | null;
      scope: { instructionId: string }[];
      suppliers: { name: string }[];
      passes: { title: string; live: boolean; expiresAt: string; madeBy: { name: string; phone: string | null } | null }[];
    } }>().data;
    expect(board.canIssue).toBe(true);
    expect(board.issuer).toEqual({ name: "Kerry Mackay", phone: "0141 496 0100" });
    // The Diary's live booking decides the day; the released hold does not.
    expect(board.rooms).toEqual(["Grand Hall"]);
    expect(board.eventLastMomentAt).toBe(eventA1Ends.toISOString());
    expect(board.defaultExpiresAt).toBe(new Date(eventA1Ends.getTime() + 7 * DAY_MS).toISOString());
    expect(board.handoff?.id).toBe(HANDOFF_A1);
    expect(board.scope.map((item) => item.instructionId).sort()).toEqual([INS_A1_BAND, INS_A1_FLORIST, INS_A1_NOTE].sort());
    expect(board.suppliers.map((supplier) => supplier.name)).toEqual(["Bloom & Co", WORDS.bandName]);
    expect(board.passes).toHaveLength(1);
    expect(board.passes[0]).toMatchObject({ title: "Bloom & Co", live: true, expiresAt: board.defaultExpiresAt });
    // The board names who made each pass, as the supplier's page does.
    expect(board.passes[0]?.madeBy).toEqual({ name: "Kerry Mackay", phone: "0141 496 0100" });
  });

  it("stops every new pass on a date: seven days after the event unless chosen, never open-ended", async () => {
    const created = await server.inject({
      method: "POST", url: "/supplier-coordination/packs", headers: staffA,
      payload: { handoffPackId: HANDOFF_A1, supplierInstructionIds: [INS_A1_FLORIST], title: "Bloom & Co" },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json<{ data: { pack: { expiresAt: string } } }>().data.pack.expiresAt)
      .toBe(new Date(eventA1Ends.getTime() + 7 * DAY_MS).toISOString());

    const refusals = await Promise.all([
      server.inject({
        method: "POST", url: "/supplier-coordination/packs", headers: staffA,
        payload: { handoffPackId: HANDOFF_A1, supplierInstructionIds: [INS_A1_BAND], title: WORDS.bandName, expiresAt: new Date(Date.now() - DAY_MS).toISOString() },
      }),
      server.inject({
        method: "POST", url: "/supplier-coordination/packs", headers: staffA,
        payload: { handoffPackId: HANDOFF_A1, supplierInstructionIds: [INS_A1_BAND], title: WORDS.bandName, expiresAt: new Date(eventA1Ends.getTime() + 31 * DAY_MS).toISOString() },
      }),
      server.inject({
        method: "POST", url: "/supplier-coordination/packs", headers: staffA,
        payload: { handoffPackId: HANDOFF_A_UNDATED, supplierInstructionIds: [INS_A_UNDATED], title: "Undated supplier", expiresAt: null },
      }),
    ]);
    expect(refusals.map((res) => res.json<{ code: string }>().code))
      .toEqual(["PASS_EXPIRY_PAST", "PASS_EXPIRY_TOO_LATE", "PASS_EXPIRY_REQUIRED"]);
    expect(refusals.every((res) => res.statusCode === 422)).toBe(true);

    // An undated event's pass opens once someone chooses its stop date.
    const chosen = new Date(Date.now() + 5 * DAY_MS).toISOString();
    const undated = await server.inject({
      method: "POST", url: "/supplier-coordination/packs", headers: staffA,
      payload: { handoffPackId: HANDOFF_A_UNDATED, supplierInstructionIds: [INS_A_UNDATED], title: "Undated supplier", expiresAt: chosen },
    });
    expect(undated.statusCode).toBe(201);
  });

  it("reads an older pass with no stop date as seven days after its event, and never as open-ended", async () => {
    async function legacyPass(packId: string, eventId: string | null, handoffId: string, token: string): Promise<void> {
      await pool.query(`INSERT INTO supplier_coordination_packs (id, venue_id, handoff_pack_id, event_id, title, status,
          source_snapshot_hash, source_digest, source_label, safe_status, issued_at, expires_at)
        VALUES ($1, $2, $3, $4, 'Older pass', 'issued', $5, $5, 'Approved snapshot v1', 'supplier_safe_operations_handoff', now(), NULL)`,
      [packId, VENUE_A, handoffId, eventId, "c".repeat(64)]);
      await pool.query("INSERT INTO supplier_coordination_share_tokens (pack_id, token_hash, token_prefix, expires_at) VALUES ($1, $2, $3, NULL)",
        [packId, createHash("sha256").update(token, "utf8").digest("hex"), token.slice(0, 8)]);
    }
    const upcoming = "legacyUpcomingToken_0123456789abcdefghijklmnop";
    const finished = "legacyFinishedToken_0123456789abcdefghijklmnop";
    const unanchored = "legacyNoEventToken_0123456789abcdefghijklmnopq";
    await legacyPass(randomUUID(), EVENT_A1, HANDOFF_A1, upcoming);
    await legacyPass(randomUUID(), EVENT_A_PAST, HANDOFF_A_PAST, finished);
    await legacyPass(randomUUID(), null, HANDOFF_A1, unanchored);

    const open = await openPass(upcoming);
    expect(open.status).toBe(200);
    expect((open.json as { data: { expiresAt: string } }).data.expiresAt)
      .toBe(new Date(eventA1Ends.getTime() + 7 * DAY_MS).toISOString());
    // Ten days after its event, the older pass stopped three days ago.
    expect((await openPass(finished)).status).toBe(404);
    // No stored date and no event to count from: it does not open.
    expect((await openPass(unanchored)).status).toBe(404);

    const board = await server.inject({ method: "GET", url: `/supplier-coordination/events/${EVENT_A1}/passes`, headers: staffA });
    const legacy = board.json<{ data: { passes: { title: string; expiryAssumed: boolean; live: boolean }[] } }>().data.passes
      .find((pass) => pass.title === "Older pass");
    expect(legacy).toMatchObject({ expiryAssumed: true, live: true });
  });

  it("keeps one live link per pass: a new link closes the one before", async () => {
    const first = await issuePass(staffA, HANDOFF_A1, [INS_A1_FLORIST], "Bloom & Co");
    const again = await server.inject({ method: "POST", url: `/supplier-coordination/packs/${first.packId}/share-token`, headers: staffA, payload: {} });
    expect(again.statusCode).toBe(201);
    const second = again.json<{ data: { token: string } }>().data.token;
    expect((await openPass(first.token)).status).toBe(404);
    expect((await openPass(second)).status).toBe(200);
  });

  it("takes the same words sent through the venue's new link as a new reply, and tells the venue again", async () => {
    const { packId, token } = await issuePass(staffA, HANDOFF_A1, [INS_A1_FLORIST], "Bloom & Co");
    const again = await server.inject({ method: "POST", url: `/supplier-coordination/packs/${packId}/share-token`, headers: staffA, payload: {} });
    expect(again.statusCode, again.body).toBe(201);
    const second = again.json<{ data: { token: string } }>().data.token;
    // The older link is closed, so what was asked through it is written as it stood then.
    const link = async (value: string): Promise<string> => {
      const { rows } = await pool.query<{ id: string }>("SELECT id FROM supplier_coordination_share_tokens WHERE token_hash = $1",
        [createHash("sha256").update(value, "utf8").digest("hex")]);
      const [row] = rows;
      if (row === undefined) throw new Error("no such link");
      return row.id;
    };
    const reply = () => server.inject({
      method: "POST", url: `/supplier-share/${second}/acknowledge`,
      payload: { status: "needs_clarification", acknowledgedByName: "Sam", note: "Which door do we load through?" },
    });
    expect((await reply()).headers["idempotency-replay"]).toBe("false");
    await pool.query("UPDATE supplier_acknowledgements SET share_token_id = $1 WHERE pack_id = $2", [await link(token), packId]);
    expect((await reply()).headers["idempotency-replay"]).toBe("false");
    // Through the same link it is the reply the venue has.
    expect((await reply()).headers["idempotency-replay"]).toBe("true");
    expect(await ackCount(packId)).toBe(2);
  });

  it("withdraws a pass before its links, as a new link takes them, so neither press ends the other", async () => {
    const { packId } = await issuePass(staffA, HANDOFF_A1, [INS_A1_FLORIST], "Bloom & Co");
    const blocker = new Client({ connectionString: testUrl, options: `-c search_path=${fixtureSchema} -c lock_timeout=20000` });
    await blocker.connect();
    try {
      await blocker.query("BEGIN");
      await blocker.query("SELECT 1 FROM supplier_coordination_packs WHERE id = $1 FOR UPDATE", [packId]);
      const withdrawn = server.inject({ method: "POST", url: `/supplier-coordination/packs/${packId}/revoke`, headers: staffA });
      await expect.poll(async () => {
        const { rows } = await pool.query<{ waiting: number }>(
          "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [fixtureSchema]);
        return rows[0]?.waiting;
      }, { timeout: 10_000 }).toBe(1);
      // It waits for the pass and holds no link meanwhile.
      const free = await blocker.query("SELECT 1 FROM supplier_coordination_share_tokens WHERE pack_id = $1 FOR UPDATE NOWAIT", [packId]);
      expect(free.rowCount).toBe(1);
      await blocker.query("COMMIT");
      expect((await withdrawn).statusCode).toBe(200);
    } finally {
      await blocker.end();
    }
  });

  it("keeps a supplier's reply, what they were shown and the name given, even if the pass itself is deleted", async () => {
    const florist = await issuePass(staffA, HANDOFF_A1, [INS_A1_FLORIST, INS_A1_NOTE], "Bloom & Co");
    const ack = await server.inject({
      method: "POST", url: `/supplier-share/${florist.token}/acknowledge`,
      payload: { status: "acknowledged", acknowledgedByName: "Sam", acknowledgedByEmail: "sam@bloom.example" },
    });
    expect(ack.statusCode).toBe(201);
    const ackId = ack.json<{ data: { id: string } }>().data.id;

    // What the foreign keys would do if anything deleted the pass.
    await pool.query("DELETE FROM supplier_acknowledgements WHERE pack_id = $1", [florist.packId]);
    await pool.query("DELETE FROM supplier_coordination_packs WHERE id = $1", [florist.packId]);

    const kept = await pool.query<{ actor_user_id: string | null; metadata: Record<string, unknown> }>(
      "SELECT actor_user_id, metadata FROM general_audit_log WHERE action = 'supplier_pass.replied' AND target_id = $1",
      [florist.packId],
    );
    expect(kept.rows).toHaveLength(1);
    expect(kept.rows[0]?.actor_user_id).toBeNull();
    expect(kept.rows[0]?.metadata).toMatchObject({
      venueId: VENUE_A,
      eventId: EVENT_A1,
      acknowledgementId: ackId,
      status: "acknowledged",
      nameGiven: "Sam",
      passTitle: "Bloom & Co",
      itemTitles: [WORDS.floristA1, WORDS.noteA1],
    });
    // The email given and any note stay with the pass; they are not copied.
    expect(JSON.stringify(kept.rows[0]?.metadata)).not.toContain("sam@bloom.example");
    expect(JSON.stringify(kept.rows[0]?.metadata)).not.toContain(florist.token);
  });

  it("withdraws a pass in one step, leaves the others open and keeps what was acknowledged", async () => {
    const florist = await issuePass(staffA, HANDOFF_A1, [INS_A1_FLORIST], "Bloom & Co");
    const band = await issuePass(staffA, HANDOFF_A1, [INS_A1_BAND], WORDS.bandName);
    await server.inject({
      method: "POST", url: `/supplier-share/${florist.token}/acknowledge`,
      payload: { status: "acknowledged", acknowledgedByName: "Sam" },
    });

    const withdraw = await server.inject({ method: "POST", url: `/supplier-coordination/packs/${florist.packId}/revoke`, headers: staffA, payload: {} });
    expect(withdraw.statusCode).toBe(200);
    expect(withdraw.json<{ data: { status: string; revokedAt: string | null } }>().data).toMatchObject({ status: "revoked" });
    // Withdrawing again changes nothing and still answers.
    const repeat = await server.inject({ method: "POST", url: `/supplier-coordination/packs/${florist.packId}/revoke`, headers: staffA, payload: {} });
    expect(repeat.statusCode).toBe(200);

    expect((await openPass(florist.token)).status).toBe(404);
    expect((await openPass(band.token)).status).toBe(200);
    expect(await ackCount(florist.packId)).toBe(1);
    const relink = await server.inject({ method: "POST", url: `/supplier-coordination/packs/${florist.packId}/share-token`, headers: staffA, payload: {} });
    expect(relink.statusCode).toBe(409);

    const board = await server.inject({ method: "GET", url: `/supplier-coordination/events/${EVENT_A1}/passes`, headers: staffA });
    const withdrawn = board.json<{ data: { passes: { id: string; live: boolean; revokedAt: string | null; acknowledgements: unknown[] }[] } }>().data.passes
      .find((pass) => pass.id === florist.packId);
    expect(withdrawn?.live).toBe(false);
    expect(withdrawn?.revokedAt).not.toBeNull();
    expect(withdrawn?.acknowledgements).toHaveLength(1);
    const audit = await pool.query("SELECT 1 FROM general_audit_log WHERE action = 'supplier_pass.withdrawn' AND target_id = $1", [florist.packId]);
    expect(audit.rowCount).toBe(1);
  });

  it("replaces a pass only with a fresh one for the same supplier on the same event, and says what changed for them", async () => {
    const original = await issuePass(staffA, HANDOFF_A1, [INS_A1_FLORIST, INS_A1_NOTE], "Bloom & Co");
    await server.inject({
      method: "POST", url: `/supplier-share/${original.token}/acknowledge`,
      payload: { status: "acknowledged", acknowledgedByName: "Sam" },
    });

    async function freshPack(handoffPackId: string, instructionIds: readonly string[], title: string): Promise<string> {
      const res = await server.inject({
        method: "POST", url: "/supplier-coordination/packs", headers: staffA,
        payload: { handoffPackId, supplierInstructionIds: instructionIds, title },
      });
      return res.json<{ data: { pack: { id: string } } }>().data.pack.id;
    }

    // Another supplier's pass, and the same supplier on another event, are refused.
    const otherHolder = await freshPack(HANDOFF_A1, [INS_A1_BAND], WORDS.bandName);
    const otherEvent = await freshPack(HANDOFF_A2, [INS_A2_FLORIST], "Bloom & Co");
    for (const packId of [otherHolder, otherEvent]) {
      const refused = await server.inject({
        method: "POST", url: `/supplier-coordination/packs/${packId}/share-token`, headers: staffA,
        payload: { supersedesPackId: original.packId },
      });
      expect(refused.statusCode).toBe(422);
    }
    expect((await openPass(original.token)).status).toBe(200);

    // The plan is compiled again; the old pass now says so on the board.
    await pool.query(`INSERT INTO handoff_packs (id, event_id, config_id, snapshot_hash, version, status, source_label, summary, compiled_at)
      VALUES ($1, $2, $3, $4, 2, 'compiled', 'Approved snapshot v2', 'Handoff', now())`, [randomUUID(), EVENT_A1, CONFIG_A, "d".repeat(64)]);
    const before = await server.inject({ method: "GET", url: `/supplier-coordination/events/${EVENT_A1}/passes`, headers: staffA });
    const stale = before.json<{ data: { passes: { id: string; planChangedAt: string | null }[] } }>().data.passes
      .find((pass) => pass.id === original.packId);
    expect(stale?.planChangedAt).not.toBeNull();
    const stalePage = await openPass(original.token);
    expect((stalePage.json as { data: { passDetails?: { planChangedAt: string | null } } }).data.passDetails?.planChangedAt).not.toBeNull();

    // The same supplier's fresh pass on the same event replaces the old one.
    const fresh = await freshPack(HANDOFF_A1, [INS_A1_FLORIST], "Bloom & Co");
    const replaced = await server.inject({
      method: "POST", url: `/supplier-coordination/packs/${fresh}/share-token`, headers: staffA,
      payload: { supersedesPackId: original.packId },
    });
    expect(replaced.statusCode).toBe(201);
    const freshToken = replaced.json<{ data: { token: string } }>().data.token;

    expect((await openPass(original.token)).status).toBe(404);
    expect(await ackCount(original.packId)).toBe(1);
    const page = await openPass(freshToken);
    expect(page.status).toBe(200);
    const details = (page.json as { data: { passDetails?: {
      changesForYou: { added: string[]; removed: string[]; changed: string[] } | null;
      venueContact: { name: string; phone: string | null } | null;
      rooms: string[];
      venueAddress: string | null;
    } } }).data.passDetails;
    expect(details?.changesForYou).toMatchObject({ added: [], removed: [WORDS.noteA1], changed: [] });
    expect(details?.venueContact).toEqual({ name: "Kerry Mackay", phone: "0141 496 0100" });
    expect(details?.rooms).toEqual(["Grand Hall"]);
    expect(details?.venueAddress).toBe("85 Glassford Street, Glasgow G1 1UH");
    // What changed is read from the same holder only: the band's pass never
    // shows the florist's earlier part.
    const bandLink = await server.inject({ method: "POST", url: `/supplier-coordination/packs/${otherHolder}/share-token`, headers: staffA, payload: {} });
    const bandPage = await openPass(bandLink.json<{ data: { token: string } }>().data.token);
    expect(bandPage.text).not.toContain(WORDS.noteA1);
    expect((bandPage.json as { data: { passDetails?: { changesForYou: unknown } } }).data.passDetails?.changesForYou).toBeNull();
  });

  // The lines from the event's own record (supplier-pass-lines.ts).
  describe("how many guests, when they eat and when to come", () => {
    const CATERING_A1 = "a1111111-1111-4111-8111-111111111607";
    const DUE_A1 = "a1111111-1111-4111-8111-111111111701";
    const DUE_OTHER_A1 = "a1111111-1111-4111-8111-111111111702";
    const DUE_A2 = "a1111111-1111-4111-8111-111111111703";
    const DUE_B1 = "b2222222-2222-4222-8222-222222222701";
    /** What the venue writes for itself, and no page outside it may carry. */
    const OURS = ["Ring Fiona on 07700 900444", "They were late last time", "Nut allergy at table six", "Clyde Catering's rival", "coeliac"] as const;
    const NOTHING = { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0, otherAllergies: "" };

    /** The sheet of the approved plan behind a handoff pack. */
    async function approve(handoffId: string, payload: Record<string, unknown>): Promise<void> {
      const [sheet] = (await pool.query<{ id: string }>("INSERT INTO configuration_sheet_snapshots (configuration_id, payload) VALUES ($1, $2) RETURNING id", [CONFIG_A, JSON.stringify(payload)])).rows;
      await pool.query("UPDATE handoff_packs SET snapshot_id = $1 WHERE id = $2", [sheet?.id, handoffId]);
    }

    interface Line { readonly kind: string; readonly changed: { readonly now: string | null } | null }
    interface Item { readonly title: string; readonly detail: string; readonly arrivalWindow: string | null; readonly sourceRef: string | null; readonly line?: Line }

    beforeEach(async () => {
      // The plan has a note on allergies and not one number.
      await approve(HANDOFF_A1, { instructions: { dietary: { ...NOTHING, otherAllergies: OURS[2] } } });
      const { rows } = await pool.query<{ starts_at: Date; id: string }>("SELECT id, starts_at FROM bookings WHERE event_id = $1 AND status = 'active'", [EVENT_A1]);
      const booking = rows[0];
      if (booking === undefined) throw new Error("the event has no booking");
      const after = (hours: number): Date => new Date(booking.starts_at.getTime() + hours * 3_600_000);
      const [a2] = (await pool.query<{ id: string }>(`INSERT INTO bookings (venue_id, space_id, event_id, kind, status, title, starts_at, ends_at)
        VALUES ($1, $2, $3, 'ink', 'active', 'Second wedding', $4, $5) RETURNING id`, [VENUE_A, SPACE_A, EVENT_A2, after(48), after(54)])).rows;
      const [b1] = (await pool.query<{ id: string }>(`INSERT INTO bookings (venue_id, space_id, event_id, kind, status, title, starts_at, ends_at)
        VALUES ($1, $2, $3, 'ink', 'active', 'Rooftop launch', $4, $5) RETURNING id`, [VENUE_B, SPACE_B, EVENT_B1, after(0), after(6)])).rows;
      await pool.query("UPDATE events SET guest_count = 120 WHERE id = $1", [EVENT_A1]);
      await pool.query(`INSERT INTO event_phases (event_id, template_key, name, sort_order, starts_at, guest_count, notes) VALUES
        ($1, 'dinner', 'Wedding breakfast', 1, $2, NULL, $3), ($1, 'room-flip', 'Room Flip', 2, $4, NULL, NULL)`, [EVENT_A1, after(3), OURS[2], after(2)]);
      await pool.query(`INSERT INTO supplier_instructions (id, handoff_pack_id, supplier_id, category, title, detail, arrival_window, source_ref, sort_order)
        VALUES ($1, $2, NULL, 'catering', 'Catering notes', 'Catering should review the hallkeeper sheet.', NULL, 'snapshot.instructions.dietary', 3)`, [CATERING_A1, HANDOFF_A1]);
      await pool.query(`INSERT INTO booking_supplier_arrivals (id, venue_id, booking_id, supplier_name, category, arrives_at, leaves_by, entrance, contact, note) VALUES
        ($1, $2, $3, 'Clyde Catering', 'caterer', $4, NULL, 'the side door', $5, $6),
        ($7, $2, $3, $8, 'caterer', $4, NULL, 'the front door', NULL, NULL),
        ($9, $2, $10, 'Clyde Catering', 'caterer', $4, NULL, 'the side door', NULL, NULL),
        ($11, $12, $13, 'Clyde Catering', 'caterer', $4, NULL, 'the side door', NULL, NULL)`,
      [DUE_A1, VENUE_A, booking.id, after(1), OURS[0], OURS[1], DUE_OTHER_A1, OURS[3], DUE_A2, a2?.id, DUE_B1, VENUE_B, b1?.id]);
    });

    async function make(payload: Record<string, unknown>): Promise<{ status: number; body: string; packId: string }> {
      const res = await server.inject({
        method: "POST", url: "/supplier-coordination/packs", headers: staffA,
        payload: { handoffPackId: HANDOFF_A1, supplierInstructionIds: [CATERING_A1], title: "Clyde Catering", ...payload },
      });
      return { status: res.statusCode, body: res.body, packId: res.statusCode === 201 ? res.json<{ data: { pack: { id: string } } }>().data.pack.id : "" };
    }
    async function link(packId: string, body: Record<string, unknown> = {}): Promise<string> {
      const res = await server.inject({ method: "POST", url: `/supplier-coordination/packs/${packId}/share-token`, headers: staffA, payload: body });
      expect(res.statusCode, res.body).toBe(201);
      return res.json<{ data: { token: string } }>().data.token;
    }
    async function read(token: string, query: string): Promise<{ text: string; items: Item[] }> {
      const res = await server.inject({ method: "GET", url: `/supplier-share/${token}${query}` });
      expect(res.statusCode, res.body).toBe(200);
      return { text: res.body, items: res.json<{ data: { items: Item[] } }>().data.items };
    }
    async function boardOf(query: string): Promise<{ text: string; data: {
      eventLines?: {
        catering: { instructionId: string; lines: { kind: string; detail: string }[] }[];
        arrivals: { id: string; arrivalWindow: string }[];
        dietary?: { aboveGuests: string | null };
      };
      passes: { id: string; eventLines?: { changed: { kind: string; now: string | null }[]; arrivalId: string | null } }[];
    } }> {
      const res = await server.inject({ method: "GET", url: `/supplier-coordination/events/${EVENT_A1}/passes${query}`, headers: staffA });
      expect(res.statusCode, res.body).toBe(200);
      return { text: res.body, data: res.json<{ data: never }>().data };
    }

    it("writes what the event and the Day Board say on the caterer's pass, and nothing the venue wrote for itself", async () => {
      const made = await make({ eventLines: { arrivalId: DUE_A1 } });
      expect(made.status, made.body).toBe(201);
      const page = await read(await link(made.packId), "?eventLines=true");
      expect(page.items.map((item) => item.line?.kind)).toEqual(["guests", "meals", "dietary", "arrival"]);
      expect(page.items[0]?.detail).toBe("About 120 guests expected. The final number is not settled yet.");
      expect(page.items[1]?.detail).toMatch(/^Wedding breakfast at \d{2}:\d{2}\.$|^Wedding breakfast on .+ at \d{2}:\d{2}\.$/u);
      expect(page.items[3]?.arrivalWindow).toMatch(/\d{2}:\d{2}, the side door$/u);
      expect(page.items.every((item) => item.line?.changed === null && item.sourceRef === null)).toBe(true);
      for (const word of [...OURS, "hallkeeper sheet", "Room Flip", DUE_A1, WORDS.bandName, WORDS.venueBName]) {
        expect(page.text, word).not.toContain(word);
      }
    });

    it("answers a page that does not ask as it always did, and keeps the arrival's id from it", async () => {
      const made = await make({ eventLines: { arrivalId: DUE_A1 } });
      const token = await link(made.packId);
      for (const query of ["", "?eventLines=false", "?eventLines=1"]) {
        const page = await read(token, query);
        expect(page.items).toHaveLength(4);
        expect(page.items.some((item) => "line" in item)).toBe(false);
        expect(page.text).not.toContain(DUE_A1);
      }
      const board = await boardOf("");
      expect(board.data).not.toHaveProperty("eventLines");
      expect(board.data.passes[0]).not.toHaveProperty("eventLines");
      // Nor does a page from before the lines get them on the passes that it makes.
      const older = await make({});
      expect((await read(await link(older.packId), "?eventLines=true")).items.map((item) => [item.title, item.line])).toEqual([["Catering notes", undefined]]);
    });

    it("brings the lines to a catering part alone, and to any other only the arrival", async () => {
      const made = await make({ supplierInstructionIds: [INS_A1_NOTE], title: "The florist", eventLines: { arrivalId: DUE_OTHER_A1 } });
      const page = await read(await link(made.packId), "?eventLines=true");
      expect(page.items.map((item) => [item.title, item.line?.kind])).toEqual([[WORDS.noteA1, undefined], ["Your arrival", "arrival"]]);
      const none = await make({ supplierInstructionIds: [INS_A1_NOTE], title: "The florist", eventLines: { arrivalId: null } });
      expect((await read(await link(none.packId), "?eventLines=true")).items.map((item) => item.title)).toEqual([WORDS.noteA1]);
    });

    it("refuses an arrival of another event, another venue or nobody's, in the same words, and makes no pass", async () => {
      const answers = [];
      for (const arrivalId of [DUE_A2, DUE_B1, randomUUID()]) answers.push(await make({ eventLines: { arrivalId } }));
      expect(answers.map((answer) => answer.status)).toEqual([422, 422, 422]);
      expect(new Set(answers.map((answer) => answer.body)).size).toBe(1);
      expect((await pool.query("SELECT id FROM supplier_coordination_packs")).rowCount).toBe(0);
    });

    it("offers this event's arrivals to the sheet, without their contact or note", async () => {
      const board = await boardOf("?eventLines=true");
      expect(board.data.eventLines?.catering.map((part) => [part.instructionId, part.lines.map((line) => line.kind)])).toEqual([[CATERING_A1, ["guests", "meals", "dietary"]]]);
      expect(board.data.eventLines?.arrivals.map((arrival) => arrival.id).sort()).toEqual([DUE_A1, DUE_OTHER_A1]);
      for (const word of OURS.slice(0, 3)) expect(board.text, word).not.toContain(word);
    });

    it("keeps what a pass says, and tells both sides what the record says since", async () => {
      const made = await make({ eventLines: { arrivalId: DUE_A1 } });
      const token = await link(made.packId);
      const before = (await read(token, "?eventLines=true")).items;
      expect((await boardOf("?eventLines=true")).data.passes[0]?.eventLines).toEqual({ changed: [], arrivalId: DUE_A1 });

      await pool.query("UPDATE events SET guest_count = 134, headcount_guaranteed = 120 WHERE id = $1", [EVENT_A1]);
      await pool.query("DELETE FROM booking_supplier_arrivals WHERE id = $1", [DUE_A1]);
      const after = (await read(token, "?eventLines=true")).items;
      expect(after.map((item) => item.detail)).toEqual(before.map((item) => item.detail));
      expect(after.map((item) => item.line?.changed ?? null)).toEqual([{ now: "120 guests guaranteed, about 134 expected." }, null, null, { now: null }]);
      expect((await boardOf("?eventLines=true")).data.passes[0]?.eventLines?.changed.map((change) => [change.kind, change.now]))
        .toEqual([["guests", "120 guests guaranteed, about 134 expected."], ["arrival", null]]);

      // A fresh pass says what is so now, and its page what changed for them.
      const fresh = await make({ eventLines: { arrivalId: null } });
      const freshToken = await link(fresh.packId, { supersedesPackId: made.packId });
      const res = await server.inject({ method: "GET", url: `/supplier-share/${freshToken}?eventLines=true` });
      const changes = res.json<{ data: { passDetails?: { changesForYou: { added: string[]; removed: string[]; changed: string[] } | null } } }>().data.passDetails?.changesForYou;
      expect(changes).toMatchObject({ added: [], removed: ["Your arrival"], changed: ["How many guests"] });
    });

    describe("how many guests need what", () => {
      const NUMBERS = "?eventLines=true&dietaryNumbers=true";
      const COUNTS = { ...NOTHING, vegetarian: 6, vegan: 2, nutFree: 2 };
      const SAYS = "6 vegetarian \u00b7 2 vegan \u00b7 2 no nuts\nOne guest can be in more than one of these.";
      const BESIDES = "The venue has written notes besides the numbers. Ask the office about them.";
      const NONE = "No dietary needs are recorded in this plan. Ask the venue whether there are any.";
      const TO_ASK = "The venue has dietary needs on record. They are not on this page: ask for the numbers before you order.";
      /** What the plan holds besides the six numbers, each in its own place. */
      const WRITTEN = ["severe sesame allergy", "Table 4 is the Reid family", "Jean Reid", "Mrs Reid is coeliac", "step-free seat for Jean", "keep it from the bride"] as const;
      const NOTED = {
        clientName: WRITTEN[2],
        instructions: { dietary: { ...COUNTS, otherAllergies: WRITTEN[0] }, accessNotes: WRITTEN[4], specialInstructions: WRITTEN[5] },
        floorPlan: { objects: [{ category: "table", label: WRITTEN[1], seats: [{ guestName: WRITTEN[2] }] }, { category: "chair", note: WRITTEN[3] }] },
      };
      const plan = (dietary: unknown, over: Record<string, unknown> = {}) => ({ instructions: { dietary }, ...over });
      const numbers = { eventLines: { arrivalId: null, dietaryNumbers: true } };

      const said = (items: readonly Item[]): (string | undefined)[] => items.filter((item) => item.line?.kind === "dietary").map((item) => item.detail);
      async function onPage(payload: Record<string, unknown> = numbers): Promise<(string | undefined)[]> {
        const made = await make(payload);
        expect(made.status, made.body).toBe(201);
        return said((await read(await link(made.packId), "?eventLines=true")).items);
      }
      /** The plan approved again, with another sheet, and compiled as the event's own. */
      async function approveAgain(payload: Record<string, unknown>): Promise<string> {
        const id = randomUUID();
        await pool.query(`INSERT INTO handoff_packs (id, event_id, config_id, snapshot_hash, version, status, source_label, summary, compiled_at)
          VALUES ($1, $2, $3, $4, 2, 'compiled', 'Approved snapshot v2', 'Handoff', clock_timestamp())`, [id, EVENT_A1, CONFIG_A, "d".repeat(64)]);
        await approve(id, payload);
        return id;
      }
      const offered = (board: Awaited<ReturnType<typeof boardOf>>): (string | undefined)[] =>
        (board.data.eventLines?.catering ?? []).map((part) => part.lines.find((line) => line.kind === "dietary")?.detail);

      it("shows the office the very line, and writes it on the pass", async () => {
        await approve(HANDOFF_A1, plan(COUNTS));
        const board = await boardOf(NUMBERS);
        expect(offered(board)).toEqual([SAYS]);
        expect(board.data.eventLines?.dietary).toEqual({ aboveGuests: null });
        expect(await onPage()).toEqual([SAYS]);
      });

      it("says that there are notes, and lets no word of the plan out: not to the office's sheet, the pass, its page or the log", async () => {
        await approve(HANDOFF_A1, NOTED);
        const board = await boardOf(NUMBERS);
        expect(offered(board)).toEqual([`${SAYS}\n${BESIDES}`]);
        const made = await make(numbers);
        const token = await link(made.packId);
        const page = await read(token, "?eventLines=true");
        expect(said(page.items)).toEqual([`${SAYS}\n${BESIDES}`]);
        const kept = await pool.query("SELECT to_jsonb(i) AS row FROM supplier_coordination_pack_items i UNION ALL SELECT to_jsonb(p) FROM supplier_coordination_packs p UNION ALL SELECT to_jsonb(l) FROM general_audit_log l");
        for (const text of [board.text, made.body, page.text, (await read(token, "")).text, JSON.stringify(kept.rows)]) {
          for (const word of WRITTEN) expect(text, word).not.toContain(word);
          expect(text).not.toMatch(/sesame|coeliac|Reid|Jean/u);
        }
      });

      it.each<[string, Record<string, unknown>, boolean]>([
        ["a note on allergies", plan({ ...COUNTS, otherAllergies: "Sesame" }), true],
        ["blanks where that note goes", plan({ ...COUNTS, otherAllergies: " \n " }), false],
        ["a note on a chair", plan(COUNTS, { floorPlan: { objects: [{ category: "chair", note: "x" }] } }), true],
        ["a note on a table", plan(COUNTS, { floorPlan: { objects: [{ category: "stage" }, { category: "table", note: "x" }] } }), true],
        ["a note on the stage", plan(COUNTS, { floorPlan: { objects: [{ category: "stage", note: "x" }] } }), false],
        ["a blank note on a chair", plan(COUNTS, { floorPlan: { objects: [{ category: "chair", note: " " }] } }), false],
        ["a sheet from before the drawn plan, with a table's note on its row", plan(COUNTS, { phases: [{ zones: [{ rows: [{ category: "table", notes: "x" }] }] }] }), true],
        ["the same with nothing in it", plan(COUNTS, { phases: [{ zones: [{ rows: [{ category: "table", notes: "" }, { category: "av", notes: "x" }] }] }] }), false],
        ["a row's words beside a drawn plan without notes", plan(COUNTS, { floorPlan: { objects: [{ category: "table" }] }, phases: [{ zones: [{ rows: [{ category: "table", notes: "Ivory linen" }] }] }] }), false],
      ])("knows a note that can hold an allergy: %s", async (_case, payload, notes) => {
        await approve(HANDOFF_A1, payload);
        expect(offered(await boardOf(NUMBERS))).toEqual([notes ? `${SAYS}\n${BESIDES}` : SAYS]);
      });

      it("never takes nothing recorded for nobody", async () => {
        for (const nothing of [plan(NOTHING), plan(null), {}, { instructions: null }, plan({})]) {
          await approve(HANDOFF_A1, nothing);
          expect(offered(await boardOf(NUMBERS)), JSON.stringify(nothing)).toEqual([NONE]);
        }
        expect(await onPage()).toEqual([NONE]);
        await approve(HANDOFF_A1, plan({ ...NOTHING, otherAllergies: WRITTEN[0] }));
        expect(await onPage()).toEqual(["No numbers are recorded in this plan.\nThe venue has written notes. Ask the office about them before you order."]);
      });

      it("goes back to asking where the plan's numbers cannot be read, and gives none of them", async () => {
        await approve(HANDOFF_A1, plan({ ...COUNTS, vegan: "two" }));
        const board = await boardOf(NUMBERS);
        expect(offered(board)).toEqual([TO_ASK]);
        expect(board.data.eventLines).not.toHaveProperty("dietary");
        expect(await onPage()).toEqual([TO_ASK]);
      });

      // Each way a part comes to be on a pass, by its category and by where it came from.
      it.each<[string, readonly (readonly [string, string | null])[], number]>([
        ["the plan's dietary notes", [["catering", "snapshot.instructions.dietary"]], 1],
        ["a meal in the day", [["catering", "event.phases"]], 1],
        ["a part somebody wrote for the kitchen", [["Catering", null]], 1],
        ["two parts for the kitchen on one pass", [["catering", "snapshot.instructions.dietary"], ["catering", "event.phases"]], 1],
        ["the kitchen's part among others", [["florist", null], ["catering", null], ["music", null]], 1],
        ["the florist", [["florist", null]], 0],
        ["the band", [["music", null]], 0],
        ["the photographer", [["photography", null]], 0],
        ["several parts, none for the kitchen", [["florist", null], ["music", null], ["photography", null], ["logistics", null]], 0],
        ["another's part that came from the same places", [["operations", "snapshot.instructions.dietary"], ["logistics", "event.phases"]], 0],
      ])("goes with the kitchen's part and with no other: %s", async (_case, parts, times) => {
        await approve(HANDOFF_A1, NOTED);
        const ids: string[] = [];
        for (const [category, source] of parts) {
          const id = randomUUID();
          ids.push(id);
          await pool.query(`INSERT INTO supplier_instructions (id, handoff_pack_id, category, title, detail, source_ref, sort_order)
            VALUES ($1, $2, $3, 'A part of the day', 'Come to the side door.', $4, 9)`, [id, HANDOFF_A1, category, source]);
        }
        const made = await make({ ...numbers, supplierInstructionIds: ids });
        const page = await read(await link(made.packId), "?eventLines=true");
        expect(said(page.items)).toEqual(Array.from({ length: times }, () => `${SAYS}\n${BESIDES}`));
        if (times === 0) for (const text of [made.body, page.text]) expect(text).not.toMatch(/vegetarian|no nuts|Dietary|written notes/u);
      });

      it("takes the numbers from the plan that the pass is made from, not from a draft and not from a newer plan", async () => {
        await approve(HANDOFF_A1, plan(COUNTS));
        // What somebody is still working on.
        await pool.query("UPDATE configurations SET metadata = $1 WHERE id = $2", [JSON.stringify(plan({ ...COUNTS, vegetarian: 99 })), CONFIG_A]);
        await pool.query("INSERT INTO configuration_sheet_snapshots (configuration_id, payload) VALUES ($1, $2)", [CONFIG_A, JSON.stringify(plan({ ...COUNTS, vegetarian: 88 }))]);
        expect(offered(await boardOf(NUMBERS))).toEqual([SAYS]);
        expect(await onPage()).toEqual([SAYS]);
        // A plan approved while the sheet was open: the pass still says what the sheet showed.
        await approveAgain(plan({ ...COUNTS, vegetarian: 7 }));
        expect(await onPage()).toEqual([SAYS]);
      });

      it("keeps a pass's numbers when the plan's change, and tells both sides which stand now, the needs that went away too", async () => {
        await approve(HANDOFF_A1, plan(COUNTS));
        const made = await make(numbers);
        const token = await link(made.packId);
        const both = async (): Promise<unknown[]> => {
          const items = (await read(token, "?eventLines=true")).items;
          expect(said(items)).toEqual([SAYS]);
          const changed = (await boardOf(NUMBERS)).data.passes.find((pass) => pass.id === made.packId)?.eventLines?.changed;
          const page = items.map((item) => item.line?.changed?.now).filter((now) => now !== undefined);
          expect(changed?.map((change) => [change.kind, change.now])).toEqual(page.map((now) => ["dietary", now]));
          return page;
        };
        expect(await both()).toEqual([]);
        // The same numbers approved again are no change.
        await approveAgain(plan(COUNTS));
        expect(await both()).toEqual([]);
        await approveAgain(plan({ ...COUNTS, vegetarian: 7, kosher: 1 }));
        expect(await both()).toEqual(["7 vegetarian \u00b7 2 vegan \u00b7 2 no nuts \u00b7 1 kosher\nOne guest can be in more than one of these."]);
        await approveAgain(plan({ ...COUNTS, otherAllergies: WRITTEN[0] }));
        expect(await both()).toEqual([`${SAYS}\n${BESIDES}`]);
        await approveAgain(plan(NOTHING));
        expect(await both()).toEqual([NONE]);
        // With no plan left to go by nobody can say that it moved.
        await pool.query("UPDATE handoff_packs SET status = 'superseded'");
        expect(await both()).toEqual([]);
      });

      it("tells the holder of a pass from before the numbers that the plan says them now, and leaves its words", async () => {
        await approve(HANDOFF_A1, plan(COUNTS));
        const made = await make({ eventLines: { arrivalId: null } });
        const token = await link(made.packId);
        const now = async (): Promise<unknown> => {
          const [line] = (await read(token, "?eventLines=true")).items.filter((item) => item.line?.kind === "dietary");
          expect(line?.detail).toBe(TO_ASK);
          return line?.line?.changed ?? null;
        };
        expect(await now()).toEqual({ now: SAYS });
        expect((await boardOf(NUMBERS)).data.passes[0]?.eventLines?.changed).toEqual([{ kind: "dietary", title: "Dietary needs", said: TO_ASK, now: SAYS }]);
        // A plan with notes and no number still says what this pass says: ask.
        await approveAgain(plan({ ...NOTHING, otherAllergies: WRITTEN[0] }));
        expect(await now()).toBeNull();
        await approveAgain(plan(NOTHING));
        expect(await now()).toEqual({ now: NONE });
      });

      it("gives no number to a page that has not asked for them, and writes none for it", async () => {
        await approve(HANDOFF_A1, NOTED);
        for (const query of ["?eventLines=true", "?eventLines=true&dietaryNumbers=false", "?dietaryNumbers=true", ""]) {
          const board = await boardOf(query);
          expect(board.text, query).not.toMatch(/vegetarian|written notes|aboveGuests/u);
          if (query.startsWith("?eventLines")) expect(offered(board)).toEqual([TO_ASK]);
          else expect(board.data).not.toHaveProperty("eventLines");
        }
        expect(await onPage({ eventLines: { arrivalId: null } })).toEqual([TO_ASK]);
      });

      it("gives a need with more guests than the event as the plan has it, and says so to the office alone", async () => {
        await approve(HANDOFF_A1, plan({ ...COUNTS, vegetarian: 130 }));
        const above = async (): Promise<string | null | undefined> => (await boardOf(NUMBERS)).data.eventLines?.dietary?.aboveGuests;
        expect(await above()).toBe("130 vegetarian is more than the 120 guests recorded. The pass says it as the plan has it, so check the plan first.");
        const made = await make(numbers);
        const page = await read(await link(made.packId), "?eventLines=true");
        expect(said(page.items)).toEqual([SAYS.replace("6 vegetarian", "130 vegetarian")]);
        expect(page.items[0]?.detail).toContain("120 guests");
        expect(page.text).not.toContain("more than the");
        // The larger of the two numbers of guests is the one to go by.
        await pool.query("UPDATE events SET headcount_guaranteed = 130 WHERE id = $1", [EVENT_A1]);
        expect(await above()).toBeNull();
        await pool.query("UPDATE events SET guest_count = 0, headcount_guaranteed = NULL WHERE id = $1", [EVENT_A1]);
        expect(await above()).toBeNull();
      });

      it("gives no line of it through a link that was taken back or is over", async () => {
        await approve(HANDOFF_A1, plan(COUNTS));
        const taken = await make(numbers);
        const takenToken = await link(taken.packId);
        await server.inject({ method: "POST", url: `/supplier-coordination/packs/${taken.packId}/revoke`, headers: staffA, payload: {} });
        const over = await make(numbers);
        const overToken = await link(over.packId);
        await pool.query("UPDATE supplier_coordination_packs SET expires_at = now() - interval '1 minute' WHERE id = $1", [over.packId]);
        for (const token of [takenToken, overToken, "n".repeat(43)]) {
          const res = await server.inject({ method: "GET", url: `/supplier-share/${token}?eventLines=true` });
          expect(res.statusCode).toBe(404);
          expect(res.body).not.toMatch(/vegetarian|dietary/iu);
        }
      });
    });
  });
});
