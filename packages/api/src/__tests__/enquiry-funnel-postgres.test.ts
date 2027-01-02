import Fastify, { type FastifyInstance } from "fastify";
import { createHash, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { Pool, type PoolClient, type QueryConfig, type QueryResult, type QueryResultRow } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  ENQUIRY_REPLY_ALARM_DEFAULT_HOURS,
  ENQUIRY_REPLY_ALARM_FROM,
  ENQUIRY_REPLY_ALARM_LIST_LIMIT,
  PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION,
  TRADES_HALL_ENQUIRY_VENUE_SLUG,
  VENUE_ACCESS_ENQUIRY_TYPE,
  VENVIEWER_PRICING_ENQUIRY_TYPE,
  proposalVersionPayloadDigest,
  type ProposalVersionPayload,
  type ReplyAlarm,
} from "@omnitwin/types";
import * as schema from "../db/schema.js";
import type { Database } from "../db/client.js";
import { enquiryRoutes } from "../routes/enquiries.js";
import { publicEnquiryRoutes } from "../routes/public-enquiries.js";
import { proposalRoutes, proposalShareRoutes } from "../routes/proposals.js";
import { bookingRoutes } from "../routes/bookings.js";
import { __resetResendClientForTests } from "../services/email.js";
import { untoldEnquiries } from "../services/enquiry-decision-email.js";
import { removeExpiredEngagementEvents, stampFirstResponse } from "../services/enquiry-funnel.js";

/** The email service's client is a stand-in that takes every email but one, so nothing leaves the process. */
const provider = vi.hoisted(() => ({ refuses: false }));
vi.mock("resend", () => ({
  Resend: class {
    readonly emails = {
      send: () => Promise.resolve(provider.refuses
        ? { data: null, error: { name: "validation_error", statusCode: 422, message: "TEST ONLY: refused" } }
        : { data: { id: "test-only-email" }, error: null }),
    };
  },
}));

// ---------------------------------------------------------------------------
// The enquiry funnel (migration 0100) at the boundary that owns each
// guarantee, on a database migrated with the whole set as production holds it:
//
//   - the first reply: only the venue's own commercial team reports one; the
//     floor, customers, a Venviewer platform admin and another venue are
//     refused and nothing is written; a reply is never before its enquiry,
//     never in the future, never by someone off the venue's team; the stamp
//     only moves earlier, and concurrent writers agree on the earliest;
//     Venviewer's own decisions and sent proposals stamp it, never across
//     venues;
//   - proposal link visits: counted once per half hour, the first kept, a
//     link opened before counting left unknown, concurrent openings counted
//     once;
//   - engagement: only on an enquiry or proposal of the venue's, each moment
//     once, nothing about the person, gone after the retention period;
//   - attribution: the referring host and cleaned tags only, read into a
//     channel; Venviewer's own pages are not a source;
//   - viewings and lost reasons in the Diary.
//
// Opt-in, disposable loopback PostgreSQL only; never reads DATABASE_URL/.env:
//   VENVIEWER_ENQUIRY_FUNNEL_TEST_DATABASE_URL=postgresql://postgres@127.0.0.1:<port>/venviewer_enquiry_funnel_test
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const testUrl = process.env["VENVIEWER_ENQUIRY_FUNNEL_TEST_DATABASE_URL"];

function assertTestTarget(raw: string): void {
  const url = new URL(raw);
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.hostname !== "127.0.0.1"
    || url.pathname !== "/venviewer_enquiry_funnel_test" || url.search !== "" || url.hash !== "") {
    throw new Error("Enquiry funnel tests require the explicit loopback venviewer_enquiry_funnel_test database");
  }
}

describe("enquiry funnel PostgreSQL target guard", () => {
  it.each([
    "postgresql://user@production.example/venviewer_enquiry_funnel_test",
    "postgresql://postgres@127.0.0.1/production",
    "postgresql://postgres@127.0.0.1/venviewer_enquiry_funnel_test?host=production.example",
  ])("rejects an unsafe target: %s", (url) => {
    expect(() => { assertTestTarget(url); }).toThrow();
  });
});

const VERSION_PAYLOAD: ProposalVersionPayload = {
  schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION,
  title: "Crawford wedding proposal",
  clientMessage: "Planning-grade proposal for your wedding on 5 June.",
  configurationId: null,
  layoutRevision: null,
  capacityNote: null,
  packageSummary: [],
  quote: null,
};

interface StampRow {
  readonly first_response_at: Date | null;
  readonly first_response_by: string | null;
  readonly first_response_channel: string | null;
  readonly first_response_recorded_at: Date | null;
}

interface Reply {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

describe.skipIf(testUrl === undefined)("the enquiry funnel on migrated PostgreSQL (migration 0100)", () => {
  const run = randomUUID().slice(0, 8);
  const venue = randomUUID();
  const otherVenue = randomUUID();
  const hall = randomUUID();
  const saloon = randomUUID();
  const theirHall = randomUUID();
  const people = {
    admin: randomUUID(),
    manager: randomUUID(),
    staff: randomUUID(),
    sales: randomUUID(),
    hallkeeper: randomUUID(),
    otherManager: randomUUID(),
    otherStaff: randomUUID(),
    platformAdmin: randomUUID(),
    client: randomUUID(),
  } as const;
  const savedTwinSlugs = process.env["TWIN_PUBLIC_VENUE_SLUGS"];
  const savedSignals = process.env["ENQUIRY_FUNNEL_BROWSER_SIGNALS"];
  const savedResendKey = process.env["RESEND_API_KEY"];

  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;

  function as(role: string, venueId: string | null, id: string, platformRole = "none"): Record<string, string> {
    return { authorization: `Bearer ${JSON.stringify({ id, email: `${role}-${run}@example.test`, role, platformRole, venueId })}` };
  }
  const asStaff = (): Record<string, string> => as("staff", venue, people.staff);
  const asSales = (): Record<string, string> => as("sales", venue, people.sales);

  async function call(method: "GET" | "POST" | "PATCH", url: string, headers: Record<string, string>, payload?: Record<string, unknown>): Promise<Reply> {
    const res = await server.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
    const text = res.body;
    return { status: res.statusCode, body: text === "" ? {} : (JSON.parse(text) as Record<string, unknown>) };
  }

  async function newEnquiry(options: {
    readonly venueId?: string;
    readonly spaceId?: string;
    readonly roomChosen?: boolean;
    readonly state?: string;
    readonly createdAt?: Date;
    readonly userId?: string;
    readonly eventType?: string;
    /** When it was sent, as its status history records it. */
    readonly sentAt?: Date;
  } = {}): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO enquiries (id, venue_id, space_id, state, name, email, created_at, updated_at, room_chosen, source, user_id, event_type)
       VALUES ($1, $2, $3, $4, 'Fixture guest', 'guest@example.test', $5, $5, $6, 'website', $7, $8)`,
      [id, options.venueId ?? venue, options.spaceId ?? hall, options.state ?? "submitted",
        options.createdAt ?? new Date(Date.now() - 3 * 3_600_000), options.roomChosen ?? true,
        options.userId ?? null, options.eventType ?? null],
    );
    if (options.sentAt !== undefined) {
      await pool.query(
        "INSERT INTO enquiry_status_history (enquiry_id, from_status, to_status, created_at) VALUES ($1, 'draft', 'submitted', $2)",
        [id, options.sentAt],
      );
    }
    return id;
  }

  async function stampOf(enquiryId: string): Promise<StampRow> {
    const { rows } = await pool.query<StampRow>(
      "SELECT first_response_at, first_response_by, first_response_channel, first_response_recorded_at FROM enquiries WHERE id = $1",
      [enquiryId],
    );
    const row = rows[0];
    if (row === undefined) throw new Error("no such enquiry");
    return row;
  }

  function report(headers: Record<string, string>, enquiryId: string, body: Record<string, unknown>): Promise<Reply> {
    return call("POST", `/enquiries/${enquiryId}/first-response`, headers, body);
  }

  async function sqlState(statement: string, values: readonly unknown[]): Promise<string | undefined> {
    try {
      await pool.query(statement, [...values]);
      return undefined;
    } catch (error) {
      return (error as { code?: string }).code;
    }
  }

  function hashToken(token: string): string {
    return createHash("sha256").update(token, "utf8").digest("hex");
  }

  /** A proposal of `venueId`, with one saved version, sent or still a draft,
   *  and a client link. */
  async function newProposal(options: {
    readonly venueId?: string;
    readonly enquiryId?: string | null;
    readonly opportunityId?: string | null;
    readonly configurationId?: string | null;
    readonly sent?: boolean;
    /** A status after a send ("changes_requested"), in place of `sent`. */
    readonly status?: "changes_requested";
  } = {}): Promise<{ readonly id: string; readonly token: string; readonly tokenId: string }> {
    const id = randomUUID();
    const sent = options.status !== undefined || (options.sent ?? true);
    await pool.query(
      `INSERT INTO proposals (id, venue_id, enquiry_id, opportunity_id, configuration_id, title, status, current_version, sent_at, sent_version, created_by)
       VALUES ($1, $2, $3, $4, $5, 'Crawford wedding proposal', $6, 1, $7, $8, $9)`,
      [id, options.venueId ?? venue, options.enquiryId ?? null, options.opportunityId ?? null, options.configurationId ?? null,
        options.status ?? (sent ? "sent" : "draft"), sent ? new Date() : null, sent ? 1 : null, people.staff],
    );
    await pool.query(
      "INSERT INTO proposal_versions (proposal_id, version, payload, coordinate_space, source_hash) VALUES ($1, 1, $2, 'real_m_v1', $3)",
      [id, JSON.stringify(VERSION_PAYLOAD), proposalVersionPayloadDigest(VERSION_PAYLOAD)],
    );
    const token = `funnelToken_${randomUUID().replaceAll("-", "")}`;
    const { rows } = await pool.query<{ id: string }>(
      "INSERT INTO proposal_share_tokens (proposal_id, token_hash, token_prefix) VALUES ($1, $2, 'funnel') RETURNING id",
      [id, hashToken(token)],
    );
    const tokenId = rows[0]?.id;
    if (tokenId === undefined) throw new Error("no token row");
    return { id, token, tokenId };
  }

  beforeAll(async () => {
    if (testUrl === undefined) throw new Error("Explicit test URL required");
    assertTestTarget(testUrl);
    process.env["TWIN_PUBLIC_VENUE_SLUGS"] = TRADES_HALL_ENQUIRY_VENUE_SLUG;
    // The suite reads what a browser sends; one case turns it off again.
    process.env["ENQUIRY_FUNNEL_BROWSER_SIGNALS"] = "on";
    // A test value: the client above is a stand-in.
    process.env["RESEND_API_KEY"] = "re_test_only_not_a_key";
    __resetResendClientForTests();
    pool = new Pool({ connectionString: testUrl, application_name: `enquiry_funnel_${run}`, max: 24 });
    const target = await pool.query<{ database: string }>("SELECT current_database() AS database");
    expect(target.rows[0]?.database).toBe("venviewer_enquiry_funnel_test");
    await migrate(drizzle(pool), { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    db = drizzle(pool, { schema });

    // The public routes resolve Trades Hall by its database slug, so the
    // fixture venue takes it; a rerun on the same database moves the last
    // run's venue aside first.
    await pool.query("UPDATE venues SET slug = slug || '-old-' || left(id::text, 8) WHERE slug = $1", [TRADES_HALL_ENQUIRY_VENUE_SLUG]);
    await db.insert(schema.venues).values([
      { id: venue, name: "TEST ONLY Trades Hall", slug: TRADES_HALL_ENQUIRY_VENUE_SLUG, address: "Disposable fixture", timezone: "Europe/London" },
      { id: otherVenue, name: "TEST ONLY elsewhere", slug: `funnel-other-${run}`, address: "Disposable fixture", timezone: "Europe/London" },
    ]);
    const room = (id: string, venueId: string, name: string, slug: string, sortOrder: number) => ({
      id, venueId, name, slug, sortOrder, widthM: "21.00", lengthM: "10.50", heightM: "7.00",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }],
    });
    await db.insert(schema.spaces).values([
      room(hall, venue, "Grand Hall", "grand-hall", 0),
      room(saloon, venue, "Saloon", "saloon", 1),
      room(theirHall, otherVenue, "Their Hall", "grand-hall", 0),
    ]);
    const person = (id: string, role: string, venueId: string | null, platformRole = "none") => ({
      id, venueId, role, platformRole, name: `${role} ${run}`, email: `${role}-${id.slice(0, 8)}@example.test`,
    });
    await db.insert(schema.users).values([
      person(people.admin, "admin", venue),
      person(people.manager, "manager", venue),
      person(people.staff, "staff", venue),
      person(people.sales, "sales", venue),
      person(people.hallkeeper, "hallkeeper", venue),
      person(people.otherManager, "manager", otherVenue),
      person(people.otherStaff, "staff", otherVenue),
      person(people.platformAdmin, "admin", null, "admin"),
      person(people.client, "client", null),
    ]);

    server = Fastify();
    // The alarm's default start (ENQUIRY_REPLY_ALARM_FROM) is a fixed date;
    // here it starts long ago, and one case below moves it.
    await server.register(enquiryRoutes, { db, prefix: "/enquiries", replyAlarmFrom: "2000-01-01T00:00:00.000Z" });
    await server.register(publicEnquiryRoutes, { db, prefix: "/public" });
    await server.register(proposalRoutes, { db, prefix: "/proposals" });
    await server.register(proposalShareRoutes, { db, prefix: "/proposal-share" });
    await server.register(bookingRoutes, { db, prefix: "/bookings" });
    await server.ready();
  }, 300_000);

  afterAll(async () => {
    if (savedTwinSlugs === undefined) delete process.env["TWIN_PUBLIC_VENUE_SLUGS"];
    else process.env["TWIN_PUBLIC_VENUE_SLUGS"] = savedTwinSlugs;
    if (savedSignals === undefined) delete process.env["ENQUIRY_FUNNEL_BROWSER_SIGNALS"];
    else process.env["ENQUIRY_FUNNEL_BROWSER_SIGNALS"] = savedSignals;
    if (savedResendKey === undefined) delete process.env["RESEND_API_KEY"];
    else process.env["RESEND_API_KEY"] = savedResendKey;
    __resetResendClientForTests();
    await server?.close();
    await pool?.end();
  }, 60_000);

  // -------------------------------------------------------------------------
  // The first reply: who may report it
  // -------------------------------------------------------------------------

  it("lets the venue's own commercial team report a reply, each named as the person who replied", async () => {
    for (const [role, id] of [["admin", people.admin], ["manager", people.manager], ["staff", people.staff], ["sales", people.sales]] as const) {
      const enquiryId = await newEnquiry();
      const res = await report(as(role, venue, id), enquiryId, { channel: "email" });
      expect(res.status, role).toBe(200);
      expect(res.body["data"]).toMatchObject({ enquiryId, changed: true, firstResponse: { byUserId: id, channel: "email" } });
      const stamp = await stampOf(enquiryId);
      expect(stamp.first_response_by).toBe(id);
      expect(stamp.first_response_channel).toBe("email");
      // A reply reported now was made now and recorded now.
      expect(stamp.first_response_at?.getTime()).toBe(stamp.first_response_recorded_at?.getTime());
    }
  });

  it("refuses the floor, customers, a Venviewer platform admin and another venue, and writes nothing", async () => {
    const enquiryId = await newEnquiry();
    const refused = [
      as("hallkeeper", venue, people.hallkeeper),
      as("planner", venue, randomUUID()),
      as("client", venue, randomUUID()),
      as("caterer", venue, randomUUID()),
      as("admin", null, people.platformAdmin, "admin"),
      as("manager", otherVenue, people.otherManager),
      as("staff", otherVenue, people.otherStaff),
    ];
    for (const headers of refused) {
      expect((await report(headers, enquiryId, { channel: "phone" })).status).toBe(403);
    }
    expect(await stampOf(enquiryId)).toMatchObject({ first_response_at: null, first_response_channel: null });
    const audit = await pool.query("SELECT count(*)::int AS n FROM general_audit_log WHERE target_id = $1", [enquiryId]);
    expect(audit.rows[0]).toEqual({ n: 0 });
  });

  it("answers 404 for an unknown enquiry and 400 for a malformed request", async () => {
    expect((await report(asStaff(), randomUUID(), { channel: "email" })).status).toBe(404);
    expect((await call("POST", "/enquiries/not-a-uuid/first-response", asStaff(), { channel: "email" })).status).toBe(400);
    const enquiryId = await newEnquiry();
    // A channel only Venviewer itself records, an unknown channel, an extra field, nothing.
    for (const body of [{ channel: "proposal" }, { channel: "decision" }, { channel: "carrier_pigeon" }, { channel: "email", note: "x" }, {}]) {
      expect((await report(asStaff(), enquiryId, body)).status).toBe(400);
    }
    expect((await stampOf(enquiryId)).first_response_at).toBeNull();
  });

  it("refuses a reply before the enquiry arrived, in the future, to a draft, or by someone off the venue's team", async () => {
    const arrived = new Date(Date.now() - 2 * 3_600_000);
    const enquiryId = await newEnquiry({ createdAt: arrived });
    const before = await report(asStaff(), enquiryId, { channel: "email", respondedAt: new Date(arrived.getTime() - 60_000).toISOString() });
    expect(before).toMatchObject({ status: 422, body: { code: "FIRST_RESPONSE_BEFORE_ENQUIRY" } });
    const future = await report(asStaff(), enquiryId, { channel: "email", respondedAt: new Date(Date.now() + 10 * 60_000).toISOString() });
    expect(future).toMatchObject({ status: 422, body: { code: "FIRST_RESPONSE_IN_FUTURE" } });
    for (const respondedBy of [people.otherManager, people.hallkeeper, randomUUID()]) {
      const offTeam = await report(asStaff(), enquiryId, { channel: "phone", respondedBy });
      expect(offTeam).toMatchObject({ status: 422, body: { code: "RESPONDER_NOT_AT_VENUE" } });
    }
    const draft = await newEnquiry({ state: "draft" });
    expect(await report(asStaff(), draft, { channel: "email" })).toMatchObject({ status: 422, body: { code: "ENQUIRY_NOT_SENT" } });
    expect((await stampOf(enquiryId)).first_response_at).toBeNull();
    expect((await stampOf(draft)).first_response_at).toBeNull();
  });

  it("measures from when the enquiry was sent, not when its draft was made", async () => {
    const drafted = new Date(Date.now() - 48 * 3_600_000);
    const sent = new Date(Date.now() - 24 * 3_600_000);
    const enquiryId = await newEnquiry({ createdAt: drafted, sentAt: sent });
    const between = await report(asStaff(), enquiryId, { channel: "email", respondedAt: new Date(sent.getTime() - 3_600_000).toISOString() });
    expect(between).toMatchObject({ status: 422, body: { code: "FIRST_RESPONSE_BEFORE_ENQUIRY" } });
    const after = await report(asStaff(), enquiryId, { channel: "email", respondedAt: new Date(sent.getTime() + 3_600_000).toISOString() });
    expect(after.status).toBe(200);
  });

  it("leaves a reply more than a week old to the venue's admin or manager", async () => {
    const arrived = new Date(Date.now() - 10 * 86_400_000);
    const enquiryId = await newEnquiry({ createdAt: arrived, sentAt: arrived });
    const nineDaysAgo = new Date(Date.now() - 9 * 86_400_000).toISOString();
    for (const headers of [asStaff(), asSales()]) {
      expect(await report(headers, enquiryId, { channel: "phone", respondedAt: nineDaysAgo }))
        .toMatchObject({ status: 422, body: { code: "FIRST_RESPONSE_TOO_OLD" } });
    }
    expect((await stampOf(enquiryId)).first_response_at).toBeNull();
    expect((await report(as("manager", venue, people.manager), enquiryId, { channel: "phone", respondedAt: nineDaysAgo })).status).toBe(200);
    // Within the week anyone on the team may.
    const recent = await newEnquiry({ createdAt: new Date(Date.now() - 5 * 86_400_000) });
    expect((await report(asSales(), recent, { channel: "phone", respondedAt: new Date(Date.now() - 4 * 86_400_000).toISOString() })).status).toBe(200);
  });

  it("records a colleague who replied, a time a little fast as now, and a reply made exactly as it arrived", async () => {
    const enquiryId = await newEnquiry();
    const colleague = await report(asStaff(), enquiryId, { channel: "phone", respondedBy: people.sales });
    expect(colleague.status).toBe(200);
    expect((await stampOf(enquiryId)).first_response_by).toBe(people.sales);

    // A phone a minute fast: within the allowed skew, recorded as the server's now.
    const fast = await newEnquiry();
    const res = await report(asStaff(), fast, { channel: "email", respondedAt: new Date(Date.now() + 60_000).toISOString() });
    expect(res.status).toBe(200);
    const stamp = await stampOf(fast);
    expect(stamp.first_response_at?.getTime()).toBeLessThanOrEqual(stamp.first_response_recorded_at?.getTime() ?? 0);

    const arrived = new Date(Date.now() - 3_600_000);
    const exact = await newEnquiry({ createdAt: arrived });
    expect((await report(asStaff(), exact, { channel: "in_person", respondedAt: arrived.toISOString() })).status).toBe(200);
    expect((await stampOf(exact)).first_response_at?.getTime()).toBe(arrived.getTime());
  });

  // -------------------------------------------------------------------------
  // The first reply: only ever earlier, whatever order writers arrive in
  // -------------------------------------------------------------------------

  it("keeps the earliest reply: a later one changes nothing, an earlier one replaces it whole, and each report is audited", async () => {
    const arrived = new Date(Date.now() - 5 * 3_600_000);
    const enquiryId = await newEnquiry({ createdAt: arrived });
    const at = (hours: number): string => new Date(arrived.getTime() + hours * 3_600_000).toISOString();

    const second = await report(asStaff(), enquiryId, { channel: "email", respondedAt: at(2) });
    expect(second.body["data"]).toMatchObject({ changed: true, firstResponse: { at: at(2), channel: "email", byUserId: people.staff } });
    const third = await report(asSales(), enquiryId, { channel: "phone", respondedAt: at(3) });
    expect(third.body["data"]).toMatchObject({ changed: false, firstResponse: { at: at(2), channel: "email", byUserId: people.staff } });
    const first = await report(asSales(), enquiryId, { channel: "phone", respondedAt: at(1) });
    expect(first.body["data"]).toMatchObject({ changed: true, firstResponse: { at: at(1), channel: "phone", byUserId: people.sales } });

    const stamp = await stampOf(enquiryId);
    expect(stamp.first_response_at?.toISOString()).toBe(at(1));
    expect(stamp.first_response_channel).toBe("phone");
    expect(stamp.first_response_by).toBe(people.sales);
    // Reported after it happened: recorded later than made.
    expect(stamp.first_response_recorded_at?.getTime()).toBeGreaterThan(stamp.first_response_at?.getTime() ?? 0);

    const audit = await pool.query<{ actor_user_id: string; changed: boolean; previous: { at: string; channel: string } | null; responded: string }>(
      `SELECT actor_user_id, (metadata->>'changed')::boolean AS changed, metadata->'previous' AS previous, metadata->>'respondedAt' AS responded
       FROM general_audit_log WHERE target_type = 'enquiry' AND target_id = $1 AND action = 'enquiry.first_response_reported'`,
      [enquiryId],
    );
    expect(audit.rows.map((row) => row.changed).sort()).toEqual([false, true, true]);
    expect(audit.rows.filter((row) => row.actor_user_id === people.sales)).toHaveLength(2);
    // The report that replaced the 2-hour reply says so: what it displaced is kept.
    const replacing = audit.rows.find((row) => row.responded === at(1));
    expect(replacing?.previous).toMatchObject({ at: at(2), channel: "email" });
    expect(audit.rows.find((row) => row.responded === at(2))?.previous).toBeNull();
  });

  it("agrees on the earliest reply when many people report at once, with who and how kept from the same report", async () => {
    const arrived = new Date(Date.now() - 4 * 3_600_000);
    const enquiryId = await newEnquiry({ createdAt: arrived });
    const reporters = [
      { headers: as("admin", venue, people.admin), by: people.admin },
      { headers: as("manager", venue, people.manager), by: people.manager },
      { headers: asStaff(), by: people.staff },
      { headers: asSales(), by: people.sales },
    ];
    const channels = ["email", "phone", "in_person", "video_call", "text_message"] as const;
    // Sixteen reports with distinct times through the afternoon, sent together in a shuffled order.
    const reports = Array.from({ length: 16 }, (_, index) => {
      const reporter = reporters[index % reporters.length];
      if (reporter === undefined) throw new Error("no reporter");
      return {
        ...reporter,
        channel: channels[index % channels.length] ?? "email",
        respondedAt: new Date(arrived.getTime() + (10 + ((index * 5) % 16) * 7) * 60_000),
      };
    }).sort(() => Math.random() - 0.5);
    const earliest = reports.reduce((best, entry) => (entry.respondedAt < best.respondedAt ? entry : best));

    const replies = await Promise.all(reports.map((entry) =>
      report(entry.headers, enquiryId, { channel: entry.channel, respondedAt: entry.respondedAt.toISOString() })));
    expect(replies.every((res) => res.status === 200)).toBe(true);

    const stamp = await stampOf(enquiryId);
    expect(stamp.first_response_at?.getTime()).toBe(earliest.respondedAt.getTime());
    expect(stamp.first_response_channel).toBe(earliest.channel);
    expect(stamp.first_response_by).toBe(earliest.by);
    // No caller was told a reply earlier than the one that stands.
    for (const res of replies) {
      const data = res.body["data"] as { firstResponse: { at: string } };
      expect(Date.parse(data.firstResponse.at)).toBeGreaterThanOrEqual(earliest.respondedAt.getTime());
    }
  }, 60_000);

  it("keeps the earliest when Venviewer's own replies race people's reports on separate connections", async () => {
    const arrived = new Date(Date.now() - 6 * 3_600_000);
    const enquiryId = await newEnquiry({ createdAt: arrived });
    const reported = Array.from({ length: 20 }, (_, index) => new Date(arrived.getTime() + (index + 1) * 11 * 60_000));
    const writes = [
      ...reported.map((at, index) => stampFirstResponse(db, {
        enquiryId, venueId: venue, at, byUserId: index % 2 === 0 ? people.staff : people.sales, channel: "phone",
      })),
      ...Array.from({ length: 4 }, () => stampFirstResponse(db, {
        enquiryId, venueId: venue, at: "now", byUserId: people.admin, channel: "decision",
      })),
    ];
    const results = await Promise.all(writes);
    expect(results.some((result) => result.changed)).toBe(true);
    const stamp = await stampOf(enquiryId);
    expect(stamp.first_response_at?.getTime()).toBe(reported[0]?.getTime());
    expect(stamp.first_response_channel).toBe("phone");
    expect(stamp.first_response_by).toBe(people.staff);
    // Another venue's id never stamps it, whatever the time.
    const foreign = await stampFirstResponse(db, {
      enquiryId, venueId: otherVenue, at: new Date(arrived.getTime() + 60_000), byUserId: people.otherManager, channel: "email",
    });
    expect(foreign).toEqual({ changed: false, stamp: null });
    expect((await stampOf(enquiryId)).first_response_at?.getTime()).toBe(reported[0]?.getTime());
  }, 60_000);

  it("re-checks a waiting write against the reply that committed first, in both orders", async () => {
    // Two transactions on their own connections. The first stamps and holds
    // its row lock; the second's UPDATE waits on it; when the first commits,
    // PostgreSQL re-evaluates the second's WHERE against the committed row.
    const race = async (firstAt: Date, secondAt: Date): Promise<StampRow> => {
      const enquiryId = await newEnquiry({ createdAt: new Date(Math.min(firstAt.getTime(), secondAt.getTime()) - 60_000) });
      const one = await pool.connect();
      const two = await pool.connect();
      try {
        await one.query("BEGIN");
        await two.query("BEGIN");
        await stampFirstResponse(drizzle(one, { schema }), { enquiryId, venueId: venue, at: firstAt, byUserId: people.staff, channel: "email" });
        const waiting = stampFirstResponse(drizzle(two, { schema }), { enquiryId, venueId: venue, at: secondAt, byUserId: people.sales, channel: "phone" });
        // The second really is blocked on the first's lock before it commits.
        await new Promise((resolve) => { setTimeout(resolve, 300); });
        const blocked = await pool.query<{ n: number }>(
          "SELECT count(*)::int AS n FROM pg_stat_activity WHERE wait_event_type = 'Lock' AND query LIKE 'update \"enquiries\"%'",
        );
        expect(blocked.rows[0]?.n).toBeGreaterThanOrEqual(1);
        await one.query("COMMIT");
        await waiting;
        await two.query("COMMIT");
      } finally {
        one.release();
        two.release();
      }
      return stampOf(enquiryId);
    };
    const early = new Date(Date.now() - 2 * 3_600_000);
    const late = new Date(Date.now() - 3_600_000);
    // The later reply committed first; the earlier one, waiting, replaces it.
    const laterFirst = await race(late, early);
    expect(laterFirst.first_response_at?.getTime()).toBe(early.getTime());
    expect(laterFirst).toMatchObject({ first_response_channel: "phone", first_response_by: people.sales });
    // The earlier reply committed first; the later one, waiting, changes nothing.
    const earlierFirst = await race(early, late);
    expect(earlierFirst.first_response_at?.getTime()).toBe(early.getTime());
    expect(earlierFirst).toMatchObject({ first_response_channel: "email", first_response_by: people.staff });
  }, 60_000);

  it("answers a report sent twice (a double press, a retry) with the same reply, and changes nothing the second time", async () => {
    const arrived = new Date(Date.now() - 3 * 3_600_000);
    const enquiryId = await newEnquiry({ createdAt: arrived });
    const body = { channel: "phone", respondedAt: new Date(arrived.getTime() + 40 * 60_000).toISOString() };
    const first = await report(asStaff(), enquiryId, body);
    const stamped = await stampOf(enquiryId);
    const again = await report(asStaff(), enquiryId, body);
    expect(first.body["data"]).toMatchObject({ changed: true, firstResponse: { at: body.respondedAt, channel: "phone", byUserId: people.staff } });
    expect(again.status).toBe(200);
    expect(again.body["data"]).toEqual({ ...(first.body["data"] as Record<string, unknown>), changed: false });
    expect(await stampOf(enquiryId)).toEqual(stamped);
    const audit = await pool.query<{ changed: boolean }>(
      `SELECT (metadata->>'changed')::boolean AS changed FROM general_audit_log
       WHERE target_id = $1 AND action = 'enquiry.first_response_reported' ORDER BY created_at`,
      [enquiryId],
    );
    expect(audit.rows.map((row) => row.changed)).toEqual([true, false]);
  });

  // -------------------------------------------------------------------------
  // The reply-time alarm (run-first item 3)
  // -------------------------------------------------------------------------

  describe("the reply-time alarm", () => {
    // A venue of its own, so the cases above (each an unanswered enquiry of
    // `venue`) do not count here.
    const alarmVenue = randomUUID();
    const alarmRoom = randomUUID();
    const alarmPeople = { admin: randomUUID(), manager: randomUUID(), staff: randomUUID(), sales: randomUUID() } as const;
    const hoursAgo = (hours: number): Date => new Date(Date.now() - hours * 3_600_000);

    beforeAll(async () => {
      await db.insert(schema.venues).values({
        id: alarmVenue, name: "TEST ONLY reply alarm", slug: `funnel-alarm-${run}`, address: "Disposable fixture", timezone: "Europe/London",
      });
      await db.insert(schema.spaces).values({
        id: alarmRoom, venueId: alarmVenue, name: "Alarm Hall", slug: "alarm-hall", sortOrder: 0, widthM: "10.00", lengthM: "10.00", heightM: "4.00",
        floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
      });
      await db.insert(schema.users).values(Object.entries(alarmPeople).map(([role, id]) => ({
        id, venueId: alarmVenue, role, platformRole: "none", name: `${role} alarm ${run}`, email: `${role}-alarm-${id.slice(0, 8)}@example.test`,
      })));
    });

    const alarmOf = (headers: Record<string, string>): Promise<Reply> => call("GET", "/enquiries/reply-alarm", headers);
    const asAlarm = (role: keyof typeof alarmPeople): Record<string, string> => as(role, alarmVenue, alarmPeople[role]);

    it("flags the venue's booking enquiries waiting past 24 hours for a first reply, the most recently flagged first", async () => {
      const at = { venueId: alarmVenue, spaceId: alarmRoom };
      const longest = await newEnquiry({ ...at, state: "under_review", createdAt: hoursAgo(50) });
      const overdue = await newEnquiry({ ...at, createdAt: hoursAgo(30) });
      const fresh = await newEnquiry({ ...at, createdAt: hoursAgo(2) });
      // Drafted 60 hours ago, sent 3 hours ago: it has waited 3 hours.
      const sentAt = hoursAgo(3);
      const sentLate = await newEnquiry({ ...at, state: "submitted", createdAt: hoursAgo(60), sentAt });
      const answered = await newEnquiry({ ...at, createdAt: hoursAgo(40) });
      expect((await report(asAlarm("sales"), answered, { channel: "email" })).status).toBe(200);
      // Not waiting on the venue: decided, withdrawn, never sent, a request, a seed fixture.
      await newEnquiry({ ...at, state: "approved", createdAt: hoursAgo(40) });
      await newEnquiry({ ...at, state: "rejected", createdAt: hoursAgo(40) });
      await newEnquiry({ ...at, state: "withdrawn", createdAt: hoursAgo(40) });
      await newEnquiry({ ...at, state: "draft", createdAt: hoursAgo(40) });
      await newEnquiry({ ...at, state: "archived", createdAt: hoursAgo(40) });
      await newEnquiry({ ...at, createdAt: hoursAgo(40), eventType: VENUE_ACCESS_ENQUIRY_TYPE });
      await newEnquiry({ ...at, createdAt: hoursAgo(40), eventType: ` ${VENVIEWER_PRICING_ENQUIRY_TYPE} ` });
      const seeded = await newEnquiry({ ...at, createdAt: hoursAgo(40) });
      await pool.query("UPDATE enquiries SET fixture_source = 'seed' WHERE id = $1", [seeded]);
      // A booking enquiry of a named occasion is a booking all the same.
      const wedding = await newEnquiry({ ...at, createdAt: hoursAgo(26), eventType: "wedding" });
      // Another venue's, long overdue.
      await newEnquiry({ venueId: otherVenue, spaceId: theirHall, createdAt: hoursAgo(80) });

      const res = await alarmOf(asAlarm("staff"));
      expect(res.status).toBe(200);
      const arrived = async (id: string): Promise<string> => {
        const { rows } = await pool.query<{ at: Date }>(
          `SELECT coalesce((SELECT min(created_at) FROM enquiry_status_history WHERE enquiry_id = e.id AND to_status = 'submitted'), e.created_at) AS at
           FROM enquiries e WHERE id = $1`, [id]);
        return (rows[0]?.at ?? new Date(Number.NaN)).toISOString();
      };
      const data = res.body["data"] as { asOf: string };
      expect(res.body["data"]).toEqual({
        thresholdHours: ENQUIRY_REPLY_ALARM_DEFAULT_HOURS,
        asOf: data.asOf,
        overdue: 3,
        untold: 0,
        longest: { id: longest, arrivedAt: await arrived(longest) },
        // As the desk lists them: the most recently flagged first.
        enquiries: [
          { id: wedding, arrivedAt: await arrived(wedding) },
          { id: overdue, arrivedAt: await arrived(overdue) },
          { id: longest, arrivedAt: await arrived(longest) },
        ],
        // The next to pass 24 hours is the one sent 3 hours ago, not the one made 2 hours ago.
        nextDueAt: new Date(sentAt.getTime() + ENQUIRY_REPLY_ALARM_DEFAULT_HOURS * 3_600_000).toISOString(),
      });
      // The server's clock, read with the alarm.
      expect(Math.abs(Date.parse(data.asOf) - Date.now())).toBeLessThan(60_000);
      // Waiting, but inside the 24 hours, or answered: not flagged.
      const flagged = (res.body["data"] as { enquiries: { id: string }[] }).enquiries.map((e) => e.id);
      for (const id of [fresh, sentLate, answered]) expect(flagged).not.toContain(id);

      // A reply recorded from the desk takes it off the alarm at once; a decision does too.
      expect((await report(asAlarm("staff"), overdue, { channel: "phone", respondedAt: hoursAgo(1).toISOString() })).status).toBe(200);
      expect((await call("POST", `/enquiries/${longest}/transition`, asAlarm("manager"), { status: "approved", from: "under_review" })).status).toBe(200);
      const after = await alarmOf(asAlarm("admin"));
      expect(after.body["data"]).toMatchObject({ overdue: 1, longest: { id: wedding }, enquiries: [{ id: wedding }] });
    });

    it("flags nothing that arrived before the desk could record a reply", async () => {
      const at = { venueId: alarmVenue, spaceId: alarmRoom };
      const before = await newEnquiry({ ...at, createdAt: hoursAgo(300) });
      const after = await newEnquiry({ ...at, createdAt: hoursAgo(100) });
      const from = hoursAgo(200).toISOString();
      const started = Fastify();
      await started.register(enquiryRoutes, { db, prefix: "/enquiries", replyAlarmFrom: from });
      await started.ready();
      try {
        const res = await started.inject({ method: "GET", url: "/enquiries/reply-alarm", headers: asAlarm("sales") });
        expect(res.statusCode).toBe(200);
        const flagged = (JSON.parse(res.body) as { data: { enquiries: { id: string }[]; longest: { id: string } | null } }).data;
        expect(flagged.enquiries.map((e) => e.id)).toContain(after);
        expect(flagged.enquiries.map((e) => e.id)).not.toContain(before);
        expect(flagged.longest?.id).toBe(after);
      } finally {
        await started.close();
      }
      // The default start is the release that brought the desk's reply control.
      expect(ENQUIRY_REPLY_ALARM_FROM).toBe("2026-11-16T00:00:00.000Z");
    });

    /** A venue of its own, with a room and one of its staff, so a case counts
     *  only the enquiries it makes. */
    async function venueOfItsOwn(label: string): Promise<{
      readonly at: { readonly venueId: string; readonly spaceId: string };
      readonly staff: string;
      readonly headers: Record<string, string>;
    }> {
      const venueId = randomUUID();
      const spaceId = randomUUID();
      const staff = randomUUID();
      await db.insert(schema.venues).values({
        id: venueId, name: `TEST ONLY reply alarm ${label}`, slug: `funnel-alarm-${label}-${run}`, address: "Disposable fixture", timezone: "Europe/London",
      });
      await db.insert(schema.spaces).values({
        id: spaceId, venueId, name: "Alarm Hall", slug: "alarm-hall", sortOrder: 0, widthM: "10.00", lengthM: "10.00", heightM: "4.00",
        floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
      });
      await db.insert(schema.users).values({
        id: staff, venueId, role: "staff", platformRole: "none", name: `staff alarm ${label} ${run}`, email: `staff-alarm-${staff.slice(0, 8)}@example.test`,
      });
      return { at: { venueId, spaceId }, staff, headers: as("staff", venueId, staff) };
    }

    it("counts every overdue enquiry past the list's limit, lists the most recent, and names the longest beyond them", async () => {
      const own = await venueOfItsOwn("many");
      const count = ENQUIRY_REPLY_ALARM_LIST_LIMIT + 1;
      // One an hour, from 25 hours ago back: every one past the mark, no two at once.
      const { rows } = await pool.query<{ id: string; created_at: Date }>(
        `INSERT INTO enquiries (id, venue_id, space_id, state, name, email, created_at, updated_at, room_chosen, source)
         SELECT gen_random_uuid(), $1, $2, 'submitted', 'Fixture guest', 'guest@example.test', arrival.at, arrival.at, true, 'website'
         FROM (SELECT now() - make_interval(hours => 24 + g) AS at FROM generate_series(1, $3::int) AS g) AS arrival
         RETURNING id, created_at`,
        [own.at.venueId, own.at.spaceId, count],
      );
      expect(rows).toHaveLength(count);
      const newestFirst = [...rows].sort((a, b) => b.created_at.getTime() - a.created_at.getTime());
      const oldest = newestFirst[newestFirst.length - 1];
      if (oldest === undefined) throw new Error("no enquiries made");

      const res = await alarmOf(own.headers);
      expect(res.status).toBe(200);
      const alarm = res.body["data"] as ReplyAlarm;
      // The count covers them all; the list stops at the limit, the most recent first.
      expect(alarm.overdue).toBe(count);
      expect(alarm.enquiries).toHaveLength(ENQUIRY_REPLY_ALARM_LIST_LIMIT);
      expect(alarm.enquiries).toEqual(newestFirst.slice(0, ENQUIRY_REPLY_ALARM_LIST_LIMIT)
        .map((row) => ({ id: row.id, arrivedAt: row.created_at.toISOString() })));
      // The longest is the oldest of them all, which the list leaves out.
      expect(alarm.longest).toEqual({ id: oldest.id, arrivedAt: oldest.created_at.toISOString() });
      expect(alarm.enquiries.map((flagged) => flagged.id)).not.toContain(oldest.id);
      expect(alarm.nextDueAt).toBeNull();
    }, 60_000);

    it("reads the count, the list and the longest as they stood at one moment, while a colleague replies", async () => {
      const own = await venueOfItsOwn("snapshot");
      const waiting = await newEnquiry({ ...own.at, createdAt: hoursAgo(30) });
      // The alarm reads through a pool whose connections let a colleague's
      // reply land between its list and its longest, as one can at any moment.
      let listed = false;
      let reply: Awaited<ReturnType<typeof stampFirstResponse>> | null = null;
      const beforeStatement = async (text: string): Promise<void> => {
        if (listed && reply === null) {
          reply = await stampFirstResponse(db, { enquiryId: waiting, venueId: own.at.venueId, at: "now", byUserId: own.staff, channel: "phone" });
        }
        if (text.includes("count(*) OVER ()")) listed = true;
      };
      const hooked = new Pool({ connectionString: testUrl, application_name: `enquiry_funnel_${run}_snapshot`, max: 2 });
      const watched = new Proxy(hooked, {
        get(pool, property, receiver): unknown {
          if (property !== "connect") return Reflect.get(pool, property, receiver);
          return async (): Promise<PoolClient> => {
            const client = await pool.connect();
            return new Proxy(client, {
              get(connection, name, connectionReceiver): unknown {
                if (name !== "query") return Reflect.get(connection, name, connectionReceiver);
                return async (config: QueryConfig<unknown[]>, values?: unknown[]): Promise<QueryResult<QueryResultRow>> => {
                  await beforeStatement(config.text);
                  return connection.query<QueryResultRow, unknown[]>(config, values);
                };
              },
            });
          };
        },
      });
      const reader = Fastify();
      await reader.register(enquiryRoutes, { db: drizzle(watched, { schema }), prefix: "/enquiries", replyAlarmFrom: "2000-01-01T00:00:00.000Z" });
      await reader.ready();
      try {
        const res = await reader.inject({ method: "GET", url: "/enquiries/reply-alarm", headers: own.headers });
        expect(res.statusCode).toBe(200);
        // The reply landed after the list was read and before the longest was.
        expect(reply).toMatchObject({ changed: true });
        // One snapshot: the enquiry the alarm counts and lists is its longest.
        const alarm = (JSON.parse(res.body) as { data: ReplyAlarm }).data;
        expect(alarm).toMatchObject({ overdue: 1, enquiries: [{ id: waiting }], longest: { id: waiting } });
      } finally {
        await reader.close();
        await hooked.end();
      }
      // The next read sees the reply.
      expect((await alarmOf(own.headers)).body["data"]).toMatchObject({ overdue: 0, enquiries: [], longest: null });
    }, 60_000);

    it("is the same alarm for each of the venue's commercial team", async () => {
      const reads = await Promise.all((["admin", "manager", "staff", "sales"] as const).map((role) => alarmOf(asAlarm(role))));
      expect(reads.map((res) => res.status)).toEqual([200, 200, 200, 200]);
      // asOf is when each read's transaction began, so concurrent reads may
      // differ by a few milliseconds; everything else is the one alarm.
      const [first, ...rest] = reads.map((res) => {
        const { asOf, ...alarm } = res.body["data"] as Record<string, unknown>;
        expect(Number.isNaN(Date.parse(String(asOf)))).toBe(false);
        return alarm;
      });
      for (const alarm of rest) expect(alarm).toEqual(first);
    });

    it("keeps to the caller's own venue and refuses everyone who does not record replies", async () => {
      // Another venue's manager reads their own venue's alarm, never this one's.
      const theirs = await alarmOf(as("manager", otherVenue, people.otherManager));
      expect(theirs.status).toBe(200);
      const ids = (theirs.body["data"] as { enquiries: { id: string }[] }).enquiries.map((e) => e.id);
      const { rows } = await pool.query<{ venue_id: string }>("SELECT DISTINCT venue_id FROM enquiries WHERE id = ANY($1::uuid[])", [ids]);
      expect(rows.map((row) => row.venue_id)).toEqual([otherVenue]);

      for (const headers of [
        as("hallkeeper", alarmVenue, randomUUID()),
        as("planner", alarmVenue, randomUUID()),
        as("client", alarmVenue, randomUUID()),
        as("caterer", alarmVenue, randomUUID()),
        // A Venviewer platform admin is not the venue's team, at no venue or
        // holding a floor role at this one; and a commercial role with no
        // venue yet has no alarm to read.
        as("admin", null, people.platformAdmin, "admin"),
        as("hallkeeper", alarmVenue, randomUUID(), "admin"),
        as("staff", null, randomUUID()),
      ]) {
        expect((await alarmOf(headers)).status).toBe(403);
      }
      expect((await server.inject({ method: "GET", url: "/enquiries/reply-alarm" })).statusCode).toBe(401);
    });
  });

  it("never lets the database hold a partial or impossible reply", async () => {
    const enquiryId = await newEnquiry();
    // Time without channel, channel without time, a person with no reply.
    expect(await sqlState("UPDATE enquiries SET first_response_at = now() WHERE id = $1", [enquiryId])).toBe("23514");
    expect(await sqlState("UPDATE enquiries SET first_response_channel = 'email' WHERE id = $1", [enquiryId])).toBe("23514");
    expect(await sqlState("UPDATE enquiries SET first_response_by = $2 WHERE id = $1", [enquiryId, people.staff])).toBe("23514");
    // Before the enquiry arrived, recorded before it was made, an unknown channel.
    expect(await sqlState(
      "UPDATE enquiries SET first_response_at = created_at - interval '1 minute', first_response_channel = 'email', first_response_recorded_at = now() WHERE id = $1",
      [enquiryId],
    )).toBe("23514");
    expect(await sqlState(
      "UPDATE enquiries SET first_response_at = now(), first_response_channel = 'email', first_response_recorded_at = now() - interval '1 minute' WHERE id = $1",
      [enquiryId],
    )).toBe("23514");
    expect(await sqlState(
      "UPDATE enquiries SET first_response_at = now(), first_response_channel = 'fax', first_response_recorded_at = now() WHERE id = $1",
      [enquiryId],
    )).toBe("23514");
  });

  // -------------------------------------------------------------------------
  // Replies Venviewer sends itself
  // -------------------------------------------------------------------------

  it("records the venue's decision as the first reply, and an earlier reported reply still replaces it", async () => {
    const arrived = new Date(Date.now() - 2 * 3_600_000);
    const enquiryId = await newEnquiry({ createdAt: arrived });
    const review = await call("POST", `/enquiries/${enquiryId}/transition`, asStaff(), { status: "under_review" });
    expect(review.status).toBe(200);
    // Reviewing is not replying.
    expect((await stampOf(enquiryId)).first_response_at).toBeNull();
    const approve = await call("POST", `/enquiries/${enquiryId}/transition`, asStaff(), { status: "approved" });
    expect(approve.status).toBe(200);
    expect(approve.body["data"]).toMatchObject({ firstResponseChannel: "decision", firstResponseBy: people.staff });
    const decided = await stampOf(enquiryId);
    expect(decided.first_response_channel).toBe("decision");
    expect(decided.first_response_at?.getTime()).toBe(decided.first_response_recorded_at?.getTime());

    const earlier = new Date(arrived.getTime() + 20 * 60_000);
    const res = await report(asSales(), enquiryId, { channel: "phone", respondedAt: earlier.toISOString() });
    expect(res.body["data"]).toMatchObject({ changed: true });
    expect((await stampOf(enquiryId)).first_response_channel).toBe("phone");
  });

  it("does not call a decision a reply when its email did not go, and still counts it as waiting", async () => {
    const enquiryId = await newEnquiry({ state: "under_review", createdAt: new Date(Date.now() - 30 * 3_600_000) });
    const alarmed = async (): Promise<string[]> => {
      const { body } = await call("GET", "/enquiries/reply-alarm", asStaff());
      return (body["data"] as { enquiries: { id: string }[] }).enquiries.map((each) => each.id);
    };
    provider.refuses = true;
    try {
      const decline = await call("POST", `/enquiries/${enquiryId}/transition`, asStaff(), { status: "rejected" });
      expect(decline.status).toBe(200);
      expect(decline.body["data"]).toMatchObject({ state: "rejected", firstResponseAt: null, firstResponseChannel: null });
      expect(decline.body["email"]).toMatchObject({ state: "not_sent", canSendAgain: true });
    } finally {
      provider.refuses = false;
    }
    expect((await stampOf(enquiryId)).first_response_at).toBeNull();
    expect(await alarmed()).toContain(enquiryId);
    // Told another way, and recorded: it waits no longer.
    expect((await call("POST", `/enquiries/${enquiryId}/first-response`, asStaff(), { channel: "phone" })).status).toBe(200);
    expect(await alarmed()).not.toContain(enquiryId);
  });

  it("still counts a decision as waiting when nothing at all is recorded of its email", async () => {
    // The API stopped after the decision was made and before a word of its email was written down.
    const decidedWithNoRecord = async (email: string | null): Promise<string> => {
      const enquiryId = await newEnquiry({ state: "under_review", createdAt: new Date(Date.now() - 30 * 3_600_000) });
      provider.refuses = true;
      try {
        expect((await call("POST", `/enquiries/${enquiryId}/transition`, asStaff(), { status: "rejected" })).status).toBe(200);
      } finally {
        provider.refuses = false;
      }
      const { rowCount } = await pool.query("DELETE FROM email_sends WHERE idempotency_key = $1", [`enquiry-rejected:${enquiryId}`]);
      expect(rowCount).toBe(1);
      await pool.query("UPDATE enquiries SET email = $2, guest_phone = '0141 496 0000' WHERE id = $1", [enquiryId, email]);
      return enquiryId;
    };
    const alarmed = async (): Promise<string[]> => {
      const { body } = await call("GET", "/enquiries/reply-alarm", asStaff());
      return (body["data"] as { enquiries: { id: string }[] }).enquiries.map((each) => each.id);
    };
    const untold = await decidedWithNoRecord("guest@example.test");
    const nobodyToWriteTo = await decidedWithNoRecord(null);
    const onlySpaces = await decidedWithNoRecord("  ");
    // Decided this moment, its email may be about to go.
    expect(await alarmed()).not.toContain(untold);

    await pool.query(
      "UPDATE enquiry_status_history SET created_at = now() - interval '2 minutes' WHERE enquiry_id = ANY($1::uuid[]) AND to_status = 'rejected'",
      [[untold, nobodyToWriteTo, onlySpaces]],
    );
    const flagged = await alarmed();
    expect(flagged).toContain(untold);
    for (const id of [nobodyToWriteTo, onlySpaces]) expect(flagged).not.toContain(id);
    // Told another way, and recorded: it waits no longer.
    expect((await call("POST", `/enquiries/${untold}/first-response`, asStaff(), { channel: "phone" })).status).toBe(200);
    expect(await alarmed()).not.toContain(untold);
  });

  describe("a client who was answered before the decision, and never told of it", () => {
    const HOUR = 3_600_000;
    interface Alarmed { readonly id: string; readonly arrivedAt: string; readonly untold?: boolean }
    const alarm = async (): Promise<ReplyAlarm> => (await call("GET", "/enquiries/reply-alarm", asStaff())).body["data"] as ReplyAlarm;
    const alarmed = async (id: string): Promise<Alarmed | undefined> => (await alarm()).enquiries.find((each) => each.id === id);

    /** Rung an hour after they wrote, and declined just now by an email that the service refused. */
    async function declinedUnheard(): Promise<{ readonly id: string; readonly arrived: number }> {
      const arrived = Date.now() - 50 * HOUR;
      const id = await newEnquiry({ state: "under_review", createdAt: new Date(arrived) });
      expect((await report(asSales(), id, { channel: "phone", respondedAt: new Date(arrived + HOUR).toISOString() })).status).toBe(200);
      expect(await alarmed(id)).toBeUndefined();
      provider.refuses = true;
      try {
        const decline = await call("POST", `/enquiries/${id}/transition`, asStaff(), { status: "rejected" });
        expect(decline.body["email"]).toMatchObject({ state: "not_sent" });
      } finally {
        provider.refuses = false;
      }
      return { id, arrived };
    }

    it("is named by the alarm, apart from those who wait for a first reply", async () => {
      const before = await alarm();
      const waits = await newEnquiry({ createdAt: new Date(Date.now() - 49 * HOUR) });
      const { id, arrived } = await declinedUnheard();
      expect(await alarmed(id)).toEqual({ id, arrivedAt: new Date(arrived).toISOString(), untold: true });
      // One that waits for its first reply is not said to be untold; and both are counted, each as what it is.
      expect(await alarmed(waits)).not.toHaveProperty("untold");
      const after = await alarm();
      expect([after.overdue - before.overdue, (after.untold ?? 0) - (before.untold ?? 0)]).toEqual([2, 1]);
      // The longest wait is one of a first reply, though somebody untold wrote before them.
      expect(after.longest).not.toHaveProperty("untold");
    });

    it("is looked for among the venue's own enquiries alone", async () => {
      const { id } = await declinedUnheard();
      const theirs = await newEnquiry({ venueId: otherVenue, spaceId: theirHall, state: "rejected", createdAt: new Date(Date.now() - 50 * HOUR) });
      await pool.query(
        "INSERT INTO email_sends (idempotency_key, recipient, subject, status, last_error) VALUES ($1, 'guest@example.test', 'TEST ONLY', 'failed', 'TEST ONLY: refused')",
        [`enquiry-rejected:${theirs}`],
      );
      const [ours, elsewhere] = await Promise.all([untoldEnquiries(db, venue), untoldEnquiries(db, otherVenue)]);
      expect([ours.includes(id), ours.includes(theirs)]).toEqual([true, false]);
      expect([elsewhere.includes(id), elsewhere.includes(theirs)]).toEqual([false, true]);
    });

    it("is named no longer once somebody has told them since, however that was", async () => {
      const ways: readonly (readonly [string, (id: string) => Promise<unknown>])[] = [
        ["rung", (id) => report(asStaff(), id, { channel: "phone" })],
        ["sent a proposal", (id) => newProposal({ enquiryId: id })],
        ["told by the decision's own email", (id) => pool.query("UPDATE email_sends SET status = 'sent', sent_at = now() WHERE idempotency_key = $1", [`enquiry-rejected:${id}`])],
      ];
      for (const [way, tell] of ways) {
        const { id } = await declinedUnheard();
        expect(await alarmed(id), way).toMatchObject({ untold: true });
        await tell(id);
        expect(await alarmed(id), way).toBeUndefined();
      }
    });

    it("is still named when what is recorded after it happened before the decision, or never reached them", async () => {
      const { id, arrived } = await declinedUnheard();
      // Reported late: a reply they had the day before.
      expect((await report(asSales(), id, { channel: "email", respondedAt: new Date(arrived + 20 * HOUR).toISOString() })).status).toBe(200);
      // A proposal still being written, and another venue's own.
      await newProposal({ enquiryId: id, sent: false });
      await newProposal({ enquiryId: id, venueId: otherVenue });
      expect(await alarmed(id)).toMatchObject({ untold: true });
      // The first reply stays what it was: the call.
      expect((await stampOf(id)).first_response_channel).toBe("phone");
    });

    it("is still named when a call recorded as made just now is put right to before the decision", async () => {
      const id = await newEnquiry({ state: "under_review", createdAt: new Date(Date.now() - 50 * HOUR) });
      provider.refuses = true;
      try {
        expect((await call("POST", `/enquiries/${id}/transition`, asStaff(), { status: "rejected" })).status).toBe(200);
      } finally {
        provider.refuses = false;
      }
      expect((await report(asSales(), id, { channel: "phone" })).status).toBe(200);
      expect(await alarmed(id)).toBeUndefined();
      expect((await report(asSales(), id, { channel: "phone", respondedAt: new Date(Date.now() - 24 * HOUR).toISOString() })).status).toBe(200);
      expect(await alarmed(id)).toMatchObject({ untold: true });
      // Rung now, and told: that call stands beside the earlier one.
      expect((await report(asStaff(), id, { channel: "phone" })).status).toBe(200);
      expect(await alarmed(id)).toBeUndefined();
    });

    it("is named also where the decision itself had been put down as their first reply", async () => {
      // As it was recorded before the email's own fate was: at the press.
      const arrived = new Date(Date.now() - 60 * HOUR);
      const id = await newEnquiry({ state: "approved", createdAt: arrived });
      await pool.query(
        `UPDATE enquiries SET first_response_at = created_at + interval '2 hours', first_response_recorded_at = created_at + interval '2 hours',
           first_response_channel = 'decision' WHERE id = $1`, [id],
      );
      await pool.query(
        "INSERT INTO email_sends (idempotency_key, recipient, subject, status, last_error) VALUES ($1, 'guest@example.test', 'TEST ONLY', 'failed', 'TEST ONLY: refused')",
        [`enquiry-approved:${id}`],
      );
      expect(await alarmed(id)).toMatchObject({ untold: true });
    });

    it("is named for a decision made anew, though the email of the first had gone", async () => {
      const id = await newEnquiry({ state: "under_review", createdAt: new Date(Date.now() - 50 * HOUR) });
      expect((await call("POST", `/enquiries/${id}/transition`, asStaff(), { status: "rejected" })).body["email"]).toMatchObject({ state: "sent" });
      expect(await alarmed(id)).toBeUndefined();
      const asAdmin = as("admin", venue, people.admin);
      expect((await call("POST", `/enquiries/${id}/transition`, asAdmin, { status: "under_review" })).status).toBe(200);
      provider.refuses = true;
      try {
        expect((await call("POST", `/enquiries/${id}/transition`, asAdmin, { status: "rejected" })).status).toBe(200);
      } finally {
        provider.refuses = false;
      }
      expect(await alarmed(id)).toMatchObject({ untold: true });
    });

    it("stays told when the same decision is pressed again, or put away and brought back", async () => {
      const { id } = await declinedUnheard();
      expect((await report(asStaff(), id, { channel: "phone" })).status).toBe(200);
      const asAdmin = as("admin", venue, people.admin);
      provider.refuses = true;
      try {
        for (const status of ["rejected", "archived", "rejected"]) {
          expect((await call("POST", `/enquiries/${id}/transition`, asAdmin, { status })).status).toBe(200);
          expect(await alarmed(id), status).toBeUndefined();
        }
      } finally {
        provider.refuses = false;
      }
      const { rows } = await pool.query<{ key: string }>("SELECT idempotency_key AS key FROM email_sends WHERE idempotency_key LIKE $1", [`enquiry-rejected:${id}%`]);
      expect(rows.map((row) => row.key)).toEqual([`enquiry-rejected:${id}`]);
    });

    it("is judged by the last time it was so decided, whose email has a name of its own", async () => {
      const { id } = await declinedUnheard();
      expect((await report(asStaff(), id, { channel: "phone" })).status).toBe(200);
      expect(await alarmed(id)).toBeUndefined();
      // Taken back, and declined again: what they were told was of the first time.
      await pool.query("UPDATE enquiries SET state = 'under_review' WHERE id = $1", [id]);
      provider.refuses = true;
      try {
        expect((await call("POST", `/enquiries/${id}/transition`, asStaff(), { status: "rejected" })).status).toBe(200);
      } finally {
        provider.refuses = false;
      }
      const { rows } = await pool.query<{ key: string }>("SELECT idempotency_key AS key FROM email_sends WHERE idempotency_key LIKE $1 ORDER BY key", [`enquiry-rejected:${id}%`]);
      expect(rows.map((row) => row.key)).toEqual([`enquiry-rejected:${id}`, `enquiry-rejected:${id}:2`]);
      expect(await alarmed(id)).toMatchObject({ untold: true });
    });
  });

  it("names nobody when a Venviewer operator, not the venue's team, makes the decision", async () => {
    const enquiryId = await newEnquiry({ state: "under_review" });
    const approve = await call("POST", `/enquiries/${enquiryId}/transition`, as("admin", null, people.platformAdmin, "admin"), { status: "approved" });
    expect(approve.status).toBe(200);
    expect(await stampOf(enquiryId)).toMatchObject({ first_response_channel: "decision", first_response_by: null });
  });

  it("shows the venue's funnel fields to its team and never to the enquiry's customer", async () => {
    const enquiryId = await newEnquiry({ userId: people.client });
    // Not yet worked, it has no event; the reply below works it and makes one (services/enquiry-event.ts).
    expect((await call("GET", `/enquiries/${enquiryId}`, asStaff())).body["data"]).toHaveProperty("eventId", null);
    expect((await report(asStaff(), enquiryId, { channel: "email" })).status).toBe(200);
    const asClient = as("client", null, people.client);
    const own = await call("GET", `/enquiries/${enquiryId}`, asClient);
    expect(own.status).toBe(200);
    const data = own.body["data"] as Record<string, unknown>;
    for (const field of ["firstResponseAt", "firstResponseBy", "firstResponseChannel", "firstResponseRecordedAt", "referrerHost", "utmSource", "acquisitionChannel", "eventId",
      "loggedByUserId", "idempotencyKey"]) {
      expect(data, field).not.toHaveProperty(field);
    }
    expect(data).toMatchObject({ id: enquiryId, state: "submitted" });
    const listed = await call("GET", "/enquiries", asClient);
    expect((listed.body["data"] as Record<string, unknown>[]).every((row) => !("firstResponseAt" in row) && !("eventId" in row))).toBe(true);
    const staffView = await call("GET", `/enquiries/${enquiryId}`, asStaff());
    expect(staffView.body["data"]).toMatchObject({ firstResponseChannel: "email", firstResponseBy: people.staff });
    // The event the reply filed it under is its team's to read, as stored (the spine's links migration,
    // `*_event_spine_links`), while the customer above never sees it.
    const [linked] = (await pool.query<{ event_id: string | null }>("SELECT event_id FROM enquiries WHERE id = $1", [enquiryId])).rows;
    expect(linked?.event_id).toEqual(expect.any(String));
    expect(staffView.body["data"]).toHaveProperty("eventId", linked?.event_id);
  });

  it("records a proposal sent as the first reply to its enquiry, or its deal's enquiry, never another venue's", async () => {
    // The proposal carries the enquiry.
    const carried = await newEnquiry();
    const direct = await newProposal({ enquiryId: carried, sent: false });
    const sent = await call("POST", `/proposals/${direct.id}/transition`, asStaff(), { status: "sent" });
    expect(sent.status).toBe(200);
    expect(await stampOf(carried)).toMatchObject({ first_response_channel: "proposal", first_response_by: people.staff });

    // The proposal's deal carries it.
    const viaDeal = await newEnquiry();
    const deal = randomUUID();
    await pool.query(
      "INSERT INTO opportunities (id, venue_id, source_enquiry_id, title) VALUES ($1, $2, $3, 'Crawford wedding')",
      [deal, venue, viaDeal],
    );
    const dealProposal = await newProposal({ opportunityId: deal, sent: false });
    expect((await call("POST", `/proposals/${dealProposal.id}/transition`, asSales(), { status: "sent" })).status).toBe(200);
    expect((await stampOf(viaDeal)).first_response_channel).toBe("proposal");

    // A proposal of this venue pointing at another venue's enquiry replies to nobody.
    const theirs = await newEnquiry({ venueId: otherVenue, spaceId: theirHall });
    const stray = await newProposal({ enquiryId: theirs, sent: false });
    expect((await call("POST", `/proposals/${stray.id}/transition`, asStaff(), { status: "sent" })).status).toBe(200);
    expect((await stampOf(theirs)).first_response_at).toBeNull();
  });

  // Release audit proposals-1: the Proposals desk sends by client link, and
  // that send recorded no first reply and told no change feed.
  it("records a proposal sent by its client link as the first reply, a changes-requested send too, never another venue's", async () => {
    const carried = await newEnquiry();
    const draft = await newProposal({ enquiryId: carried, sent: false });
    expect((await call("POST", `/proposals/${draft.id}/share-token`, asStaff(), {})).status).toBe(201);
    expect(await stampOf(carried)).toMatchObject({ first_response_channel: "proposal", first_response_by: people.staff });

    // The client asked for changes; the new version goes back by a new link.
    const returned = await newEnquiry();
    const changes = await newProposal({ enquiryId: returned, status: "changes_requested" });
    expect((await call("POST", `/proposals/${changes.id}/share-token`, asSales(), {})).status).toBe(201);
    expect(await stampOf(returned)).toMatchObject({ first_response_channel: "proposal", first_response_by: people.sales });

    // A proposal of this venue pointing at another venue's enquiry replies to nobody.
    const theirs = await newEnquiry({ venueId: otherVenue, spaceId: theirHall });
    const stray = await newProposal({ enquiryId: theirs, sent: false });
    expect((await call("POST", `/proposals/${stray.id}/share-token`, asStaff(), {})).status).toBe(201);
    expect((await stampOf(theirs)).first_response_at).toBeNull();
  });

  it("tells the event's change feed of a send by link, as of a send by status", async () => {
    const configurationId = randomUUID(), eventId = randomUUID();
    await pool.query(
      `INSERT INTO configurations (id, venue_id, space_id, name, slug, layout_style)
       VALUES ($1, $2, $3, 'Crawford wedding layout', 'crawford', 'custom')`,
      [configurationId, venue, hall],
    );
    await pool.query("INSERT INTO events (id, venue_id, created_by, name) VALUES ($1, $2, $3, 'Crawford wedding')",
      [eventId, venue, people.staff]);
    await pool.query(
      "INSERT INTO event_configuration_links (event_id, configuration_id, link_type) VALUES ($1, $2, 'variant_configuration')",
      [eventId, configurationId],
    );
    const proposal = await newProposal({ configurationId, sent: false });
    expect((await call("POST", `/proposals/${proposal.id}/share-token`, asStaff(), {})).status).toBe(201);
    const { rows } = await pool.query<{ source_kind: string; proposal_id: string | null; summary: string }>(
      "SELECT source_kind, proposal_id, summary FROM event_plan_changes WHERE event_id = $1", [eventId],
    );
    expect(rows).toEqual([{ source_kind: "proposal", proposal_id: proposal.id, summary: "Crawford wedding proposal moved from draft to sent." }]);
  });

  // -------------------------------------------------------------------------
  // Proposal link visits
  // -------------------------------------------------------------------------

  async function views(tokenId: string): Promise<{ view_count: number | null; first_viewed_at: Date | null; last_viewed_at: Date | null }> {
    const { rows } = await pool.query<{ view_count: number | null; first_viewed_at: Date | null; last_viewed_at: Date | null }>(
      "SELECT view_count, first_viewed_at, last_viewed_at FROM proposal_share_tokens WHERE id = $1",
      [tokenId],
    );
    const row = rows[0];
    if (row === undefined) throw new Error("no token");
    return row;
  }

  it("counts a link's visits half an hour apart and keeps its first", async () => {
    const proposal = await newProposal();
    expect(await views(proposal.tokenId)).toMatchObject({ view_count: 0, first_viewed_at: null, last_viewed_at: null });
    for (let open = 0; open < 3; open += 1) {
      expect((await call("GET", `/proposal-share/${proposal.token}`, {})).status).toBe(200);
    }
    const once = await views(proposal.tokenId);
    expect(once.view_count).toBe(1);
    expect(once.first_viewed_at).not.toBeNull();

    // The last opening slid back past the visit gap: the next is a new visit.
    await pool.query(
      "UPDATE proposal_share_tokens SET last_viewed_at = last_viewed_at - interval '31 minutes', first_viewed_at = first_viewed_at - interval '31 minutes' WHERE id = $1",
      [proposal.tokenId],
    );
    const firstBefore = (await views(proposal.tokenId)).first_viewed_at;
    expect((await call("GET", `/proposal-share/${proposal.token}`, {})).status).toBe(200);
    const twice = await views(proposal.tokenId);
    expect(twice.view_count).toBe(2);
    expect(twice.first_viewed_at?.getTime()).toBe(firstBefore?.getTime());
    expect(twice.last_viewed_at?.getTime()).toBeGreaterThan(twice.first_viewed_at?.getTime() ?? 0);
  });

  it("counts many openings at once as one visit", async () => {
    const proposal = await newProposal();
    const opened = await Promise.all(Array.from({ length: 12 }, () => call("GET", `/proposal-share/${proposal.token}`, {})));
    expect(opened.every((res) => res.status === 200)).toBe(true);
    expect(await views(proposal.tokenId)).toMatchObject({ view_count: 1 });
  }, 60_000);

  it("leaves a link opened before counting began unknown, rather than calling a later visit its first", async () => {
    // Opened before migration 0100: the migration left both unknown.
    const before = await newProposal();
    await pool.query("UPDATE proposal_share_tokens SET last_viewed_at = now() - interval '2 days', view_count = NULL WHERE id = $1", [before.tokenId]);
    // Opened by the release before this one while 0100 was already applied.
    const between = await newProposal();
    await pool.query("UPDATE proposal_share_tokens SET last_viewed_at = now() - interval '2 hours' WHERE id = $1", [between.tokenId]);
    for (const proposal of [before, between]) {
      expect((await call("GET", `/proposal-share/${proposal.token}`, {})).status).toBe(200);
      const after = await views(proposal.tokenId);
      expect(after.view_count).toBeNull();
      expect(after.first_viewed_at).toBeNull();
      expect(Date.now() - (after.last_viewed_at?.getTime() ?? 0)).toBeLessThan(60_000);
    }
    // The database refuses a count with no first visit, or a first with no count.
    expect(await sqlState("UPDATE proposal_share_tokens SET view_count = 3 WHERE id = $1", [before.tokenId])).toBe("23514");
    expect(await sqlState("UPDATE proposal_share_tokens SET first_viewed_at = now() - interval '1 day', view_count = 0 WHERE id = $1", [between.tokenId])).toBe("23514");
  });

  it("does not count a refused opening: a revoked link or an unsent proposal", async () => {
    const revoked = await newProposal();
    await pool.query("UPDATE proposal_share_tokens SET revoked_at = now() WHERE id = $1", [revoked.tokenId]);
    expect((await call("GET", `/proposal-share/${revoked.token}`, {})).status).toBe(404);
    expect(await views(revoked.tokenId)).toMatchObject({ view_count: 0, last_viewed_at: null });
    const draft = await newProposal({ sent: false });
    expect((await call("GET", `/proposal-share/${draft.token}`, {})).status).toBe(404);
    expect(await views(draft.tokenId)).toMatchObject({ view_count: 0, last_viewed_at: null });
  });

  // -------------------------------------------------------------------------
  // Engagement, only on an enquiry or proposal of the venue's
  // -------------------------------------------------------------------------

  it("records a walk on the proposal it came from, once per window, however many reports arrive together", async () => {
    const proposal = await newProposal();
    const reports = await Promise.all(Array.from({ length: 8 }, () =>
      call("POST", `/proposal-share/${proposal.token}/engagement`, {}, { kind: "twin_walk_30s" })));
    expect(reports.every((res) => res.status === 200)).toBe(true);
    expect(reports.filter((res) => (res.body["data"] as { recorded: boolean }).recorded)).toHaveLength(1);
    const rows = await pool.query("SELECT venue_id, kind, enquiry_id, proposal_id FROM venue_engagement_events WHERE proposal_id = $1", [proposal.id]);
    expect(rows.rows).toEqual([{ venue_id: venue, kind: "twin_walk_30s", enquiry_id: null, proposal_id: proposal.id }]);

    // Past the window the same walk is a new moment.
    await pool.query("UPDATE venue_engagement_events SET recorded_at = recorded_at - interval '31 minutes' WHERE proposal_id = $1", [proposal.id]);
    const later = await call("POST", `/proposal-share/${proposal.token}/engagement`, {}, { kind: "twin_walk_30s" });
    expect(later.body["data"]).toEqual({ recorded: true });
  }, 60_000);

  it("refuses engagement for a link that opens nothing, and a malformed report", async () => {
    const revoked = await newProposal();
    await pool.query("UPDATE proposal_share_tokens SET revoked_at = now() WHERE id = $1", [revoked.tokenId]);
    expect((await call("POST", `/proposal-share/${revoked.token}/engagement`, {}, { kind: "twin_walk_30s" })).status).toBe(404);
    const draft = await newProposal({ sent: false });
    expect((await call("POST", `/proposal-share/${draft.token}/engagement`, {}, { kind: "twin_walk_30s" })).status).toBe(404);
    expect((await call("POST", "/proposal-share/funnelToken_unknown_0123456789abcdef/engagement", {}, { kind: "twin_walk_30s" })).status).toBe(404);
    const live = await newProposal();
    for (const body of [{ kind: "page_view" }, { kind: "twin_walk_30s", visitorId: "abc" }, {}]) {
      expect((await call("POST", `/proposal-share/${live.token}/engagement`, {}, body)).status).toBe(400);
    }
    const counted = await pool.query("SELECT count(*)::int AS n FROM venue_engagement_events WHERE proposal_id = ANY($1::uuid[])", [[revoked.id, draft.id, live.id]]);
    expect(counted.rows[0]).toEqual({ n: 0 });
  });

  it("holds nothing about the person, belongs to exactly one enquiry or proposal of its venue, and goes with it", async () => {
    const columns = await pool.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'venue_engagement_events' ORDER BY ordinal_position",
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual(["id", "venue_id", "kind", "enquiry_id", "proposal_id", "space_id", "recorded_at"]);

    const enquiryId = await newEnquiry();
    const proposal = await newProposal();
    const theirs = await newEnquiry({ venueId: otherVenue, spaceId: theirHall });
    const insert = "INSERT INTO venue_engagement_events (venue_id, kind, enquiry_id, proposal_id, space_id) VALUES ($1, $2, $3, $4, $5)";
    // Neither subject, or both.
    expect(await sqlState(insert, [venue, "twin_walk_30s", null, null, null])).toBe("23514");
    expect(await sqlState(insert, [venue, "twin_walk_30s", enquiryId, proposal.id, null])).toBe("23514");
    // Another venue's enquiry, or another venue's room, filed under this venue.
    expect(await sqlState(insert, [venue, "twin_walk_30s", theirs, null, null])).toBe("23503");
    expect(await sqlState(insert, [venue, "twin_walk_30s", enquiryId, null, theirHall])).toBe("23503");
    // An unknown kind.
    expect(await sqlState(insert, [venue, "page_view", enquiryId, null, null])).toBe("23514");

    expect(await sqlState(insert, [venue, "twin_walk_30s", enquiryId, null, hall])).toBeUndefined();
    await pool.query("DELETE FROM enquiries WHERE id = $1", [enquiryId]);
    const left = await pool.query("SELECT count(*)::int AS n FROM venue_engagement_events WHERE enquiry_id = $1", [enquiryId]);
    expect(left.rows[0]).toEqual({ n: 0 });
  });

  it("removes engagement events once they pass the retention period, and only those", async () => {
    const enquiryId = await newEnquiry();
    const old = randomUUID();
    const recent = randomUUID();
    await pool.query(
      `INSERT INTO venue_engagement_events (id, venue_id, kind, enquiry_id, recorded_at) VALUES
       ($1, $3, 'twin_walk_30s', $4, now() - interval '24 months 1 day'),
       ($2, $3, 'twin_walk_30s', $4, now() - interval '23 months')`,
      [old, recent, venue, enquiryId],
    );
    expect(await removeExpiredEngagementEvents(db)).toBeGreaterThanOrEqual(1);
    const kept = await pool.query<{ id: string }>("SELECT id FROM venue_engagement_events WHERE id = ANY($1::uuid[])", [[old, recent]]);
    expect(kept.rows.map((row) => row.id)).toEqual([recent]);
  });

  // -------------------------------------------------------------------------
  // Where an enquiry came from, and what came with it
  // -------------------------------------------------------------------------

  async function guestEnquiry(extra: Record<string, unknown>): Promise<string> {
    const res = await call("POST", "/public/enquiries", {}, {
      venueSlug: TRADES_HALL_ENQUIRY_VENUE_SLUG,
      email: `guest-${randomUUID().slice(0, 8)}@example.test`,
      source: "website",
      ...extra,
    });
    expect(res.status).toBe(201);
    return (res.body["data"] as { enquiryId: string }).enquiryId;
  }

  async function attributionOf(enquiryId: string): Promise<Record<string, string | null>> {
    const { rows } = await pool.query<Record<string, string | null>>(
      `SELECT referrer_host, utm_source, utm_medium, utm_campaign, acquisition_channel
       FROM enquiries WHERE id = $1`,
      [enquiryId],
    );
    const row = rows[0];
    if (row === undefined) throw new Error("no enquiry");
    return row;
  }

  it("keeps only the referring host and cleaned tags, and reads them into a channel", async () => {
    const listing = await guestEnquiry({
      attribution: {
        referrer: "https://www.Hitched.co.uk/wedding-venues/trades-hall?session=abc123",
        utm: { source: "Hitched", medium: "listing", campaign: "Autumn  2026!", content: "jo.bloggs@example.com" },
      },
    });
    // utm_content is never read: email tools put per-recipient ids there.
    expect(await attributionOf(listing)).toEqual({
      referrer_host: "hitched.co.uk",
      utm_source: "hitched",
      utm_medium: "listing",
      utm_campaign: "autumn 2026",
      acquisition_channel: "listing",
    });

    const assistant = await guestEnquiry({ attribution: { utm: { source: "chatgpt.com" } } });
    expect((await attributionOf(assistant)).acquisition_channel).toBe("assistant");

    // The venue's own website, and Venviewer's own pages.
    const venueSite = await guestEnquiry({ attribution: { referrer: "https://www.tradeshallglasgow.co.uk/contact/" } });
    expect(await attributionOf(venueSite)).toMatchObject({ referrer_host: "tradeshallglasgow.co.uk", acquisition_channel: "venue_website" });
    const internal = await guestEnquiry({ attribution: { referrer: "https://venviewer.com/rooms/grand-hall" } });
    expect(await attributionOf(internal)).toMatchObject({ referrer_host: null, acquisition_channel: "direct" });

    // Nothing sent: nothing captured, which is not the same as direct.
    const none = await guestEnquiry({});
    expect(await attributionOf(none)).toEqual({
      referrer_host: null, utm_source: null, utm_medium: null, utm_campaign: null, acquisition_channel: null,
    });

    // Attribution never costs the guest the enquiry: what cannot be read is
    // dropped, an unknown key is never stored, and a hostile referrer is kept
    // as nothing.
    const odd = await guestEnquiry({ attribution: { referrer: "android-app:<img src=x onerror=alert(1)>", fingerprint: "abc" } });
    expect(await attributionOf(odd)).toMatchObject({ referrer_host: null, acquisition_channel: "direct" });
    const unreadable = await guestEnquiry({ attribution: "https://hitched.co.uk" });
    expect((await attributionOf(unreadable)).acquisition_channel).toBeNull();
    // The database refuses a tag without its channel, and a referrer that is not a hostname.
    expect(await sqlState("UPDATE enquiries SET utm_source = 'hitched' WHERE id = $1", [none])).toBe("23514");
    expect(await sqlState("UPDATE enquiries SET referrer_host = '<img src=x>', acquisition_channel = 'referral' WHERE id = $1", [none])).toBe("23514");
    expect(await sqlState("UPDATE enquiries SET referrer_host = 'jo@example.com', acquisition_channel = 'referral' WHERE id = $1", [none])).toBe("23514");
    expect(await sqlState("UPDATE enquiries SET referrer_host = 'com.google.android.gm', acquisition_channel = 'email' WHERE id = $1", [none])).toBeUndefined();
  });

  it("keeps nothing a browser sends while the switch is off, and answers 404 for a proposal page's engagement", async () => {
    process.env["ENQUIRY_FUNNEL_BROWSER_SIGNALS"] = "off";
    try {
      const enquiryId = await guestEnquiry({
        attribution: { referrer: "https://www.hitched.co.uk/", utm: { source: "hitched" } },
        engagement: ["twin_walk_30s"],
      });
      expect((await attributionOf(enquiryId)).acquisition_channel).toBeNull();
      const events = await pool.query("SELECT count(*)::int AS n FROM venue_engagement_events WHERE enquiry_id = $1", [enquiryId]);
      expect(events.rows[0]).toEqual({ n: 0 });
      const proposal = await newProposal();
      expect((await call("POST", `/proposal-share/${proposal.token}/engagement`, {}, { kind: "twin_walk_30s" })).status).toBe(404);
    } finally {
      process.env["ENQUIRY_FUNNEL_BROWSER_SIGNALS"] = "on";
    }
  });

  it("attaches what happened before an enquiry to that enquiry and its room, and refuses a repeated or unknown kind", async () => {
    const roomed = await guestEnquiry({ roomSlug: "saloon", engagement: ["twin_walk_30s"] });
    const roomedRows = await pool.query("SELECT venue_id, kind, enquiry_id, proposal_id, space_id FROM venue_engagement_events WHERE enquiry_id = $1", [roomed]);
    expect(roomedRows.rows).toEqual([{ venue_id: venue, kind: "twin_walk_30s", enquiry_id: roomed, proposal_id: null, space_id: saloon }]);

    // A guest who named no room: the walk is the venue's, filed under no room.
    const unroomed = await guestEnquiry({ engagement: ["twin_walk_30s"] });
    const unroomedRows = await pool.query("SELECT space_id FROM venue_engagement_events WHERE enquiry_id = $1", [unroomed]);
    expect(unroomedRows.rows).toEqual([{ space_id: null }]);

    // A repeated kind counts once, a kind this release does not know is dropped,
    // and neither costs the guest the enquiry.
    const repeated = await guestEnquiry({ engagement: ["twin_walk_30s", "twin_walk_30s", "page_view"] });
    const repeatedRows = await pool.query("SELECT kind FROM venue_engagement_events WHERE enquiry_id = $1", [repeated]);
    expect(repeatedRows.rows).toEqual([{ kind: "twin_walk_30s" }]);
    const unknown = await guestEnquiry({ engagement: ["page_view"] });
    const unknownRows = await pool.query("SELECT count(*)::int AS n FROM venue_engagement_events WHERE enquiry_id = $1", [unknown]);
    expect(unknownRows.rows[0]).toEqual({ n: 0 });
  });

  it("admits the listing and assistant touchpoints and nothing outside the seven", async () => {
    const enquiryId = await newEnquiry();
    for (const source of ["listing", "assistant"]) {
      expect(await sqlState("UPDATE enquiries SET source = $2 WHERE id = $1", [enquiryId, source])).toBeUndefined();
    }
    expect(await sqlState("UPDATE enquiries SET source = 'billboard' WHERE id = $1", [enquiryId])).toBe("23514");
  });

  // -------------------------------------------------------------------------
  // Viewings and lost reasons in the Diary
  // -------------------------------------------------------------------------

  let slot = 0;
  /** A fresh interval each time, hours ahead, so no two fixtures collide. */
  function interval(minutes = 45): { startsAt: string; endsAt: string } {
    slot += 1;
    const start = new Date(Date.UTC(2027, 0, 4, 9, 0, 0) + slot * 3 * 3_600_000);
    return { startsAt: start.toISOString(), endsAt: new Date(start.getTime() + minutes * 60_000).toISOString() };
  }

  it("books a viewing for an enquiry: in its room, hosted by whoever books it, with no event", async () => {
    const enquiryId = await newEnquiry({ spaceId: saloon });
    const res = await call("POST", "/bookings/viewings", asStaff(), { enquiryId, ...interval() });
    expect(res.status).toBe(201);
    expect(res.body["data"]).toMatchObject({
      kind: "viewing", status: "active", state: "viewing", enquiryId, spaceId: saloon, eventId: null,
      ownerUserId: people.staff, title: "Fixture guest", rank: null, lostReason: null,
    });
    // Asked for again (a double press, a retry): the same viewing, not a second.
    const first = res.body["data"] as { id: string; startsAt: string; endsAt: string };
    const again = await call("POST", "/bookings/viewings", asStaff(), { enquiryId, startsAt: first.startsAt, endsAt: first.endsAt });
    expect(again.status).toBe(200);
    expect((again.body["data"] as { id: string }).id).toBe(first.id);
    const count = await pool.query("SELECT count(*)::int AS n FROM bookings WHERE enquiry_id = $1 AND kind = 'viewing'", [enquiryId]);
    expect(count.rows[0]).toEqual({ n: 1 });
    // Called off.
    const id = first.id;
    const cancelled = await call("POST", `/bookings/${id}/transition`, asStaff(), { toState: "cancelled" });
    expect(cancelled.status).toBe(200);
    expect(cancelled.body["data"]).toMatchObject({ kind: "viewing", status: "cancelled" });
  });

  it("answers a viewing asked for again as booked only when it is the same viewing: a different end, note, title or host is refused, and the first stands unchanged", async () => {
    const enquiryId = await newEnquiry({ spaceId: saloon });
    const slotAsked = interval(30);
    const asked = { enquiryId, ...slotAsked, notes: "Meet at the front door" };
    const first = await call("POST", "/bookings/viewings", asStaff(), asked);
    expect(first.status).toBe(201);
    const stands = first.body["data"] as { id: string; endsAt: string };

    // The same enquiry, room and start, with something else asked of it: none
    // of these is the viewing that stands, so none is answered as booked.
    const later = new Date(Date.parse(slotAsked.endsAt) + 30 * 60_000).toISOString();
    const differing: readonly (readonly [string, Record<string, unknown>])[] = [
      ["a later end", { ...asked, endsAt: later }],
      ["another note", { ...asked, notes: "Meet at the side door" }],
      ["no note", { enquiryId, ...slotAsked }],
      ["another title", { ...asked, title: "Fixture guest, second visit" }],
      ["another host", { ...asked, ownerUserId: people.admin }],
    ];
    for (const [what, body] of differing) {
      const res = await call("POST", "/bookings/viewings", asStaff(), body);
      expect(res, what).toMatchObject({
        status: 409,
        body: { code: "VIEWING_EXISTS", details: { booking: {
          id: stands.id, endsAt: stands.endsAt, notes: "Meet at the front door", title: "Fixture guest", ownerUserId: people.staff,
        } } },
      });
    }
    // A colleague asking for the very same viewing would host it: not the same either.
    const colleague = await call("POST", "/bookings/viewings", as("admin", venue, people.admin), asked);
    expect(colleague).toMatchObject({ status: 409, body: { code: "VIEWING_EXISTS" } });

    // The same request again (a double press, a retry) is still the first
    // viewing, also with the room, title and host said outright, and with the
    // host's id written in capitals, which names the same person.
    for (const body of [
      asked,
      { ...asked, spaceId: saloon, title: "Fixture guest", ownerUserId: people.staff },
      { ...asked, ownerUserId: people.staff.toUpperCase() },
    ]) {
      const again = await call("POST", "/bookings/viewings", asStaff(), body);
      expect(again.status, JSON.stringify(body)).toBe(200);
      expect((again.body["data"] as { id: string }).id).toBe(stands.id);
    }

    // One viewing, exactly as it was first booked.
    const rows = await pool.query<{ id: string; ends_at: Date; notes: string | null; title: string; owner_user_id: string | null }>(
      "SELECT id, ends_at, notes, title, owner_user_id FROM bookings WHERE enquiry_id = $1 AND kind = 'viewing'", [enquiryId]);
    expect(rows.rows).toEqual([{
      id: stands.id, ends_at: new Date(slotAsked.endsAt), notes: "Meet at the front door", title: "Fixture guest", owner_user_id: people.staff,
    }]);
  });

  it("refuses a viewing outside the Diary's writers, another venue's room or host, or a room the guest never chose", async () => {
    const enquiryId = await newEnquiry();
    for (const headers of [asSales(), as("manager", venue, people.manager), as("hallkeeper", venue, people.hallkeeper),
      as("staff", otherVenue, people.otherStaff), as("admin", null, people.platformAdmin, "admin")]) {
      expect((await call("POST", "/bookings/viewings", headers, { enquiryId, ...interval() })).status).toBe(403);
    }
    expect(await call("POST", "/bookings/viewings", asStaff(), { enquiryId, spaceId: theirHall, ...interval() }))
      .toMatchObject({ status: 400, body: { code: "SPACE_VENUE_MISMATCH" } });
    expect(await call("POST", "/bookings/viewings", asStaff(), { enquiryId, ownerUserId: people.otherStaff, ...interval() }))
      .toMatchObject({ status: 400, body: { code: "OWNER_VENUE_MISMATCH" } });
    const unroomed = await newEnquiry({ roomChosen: false });
    expect(await call("POST", "/bookings/viewings", asStaff(), { enquiryId: unroomed, ...interval() }))
      .toMatchObject({ status: 400, body: { code: "ROOM_NOT_CHOSEN" } });
    expect((await call("POST", "/bookings/viewings", asStaff(), { enquiryId: unroomed, spaceId: hall, ...interval() })).status).toBe(201);
    expect((await call("POST", "/bookings/viewings", asStaff(), { enquiryId: randomUUID(), ...interval() })).status).toBe(404);
    // Never for a draft nobody has sent, nor for a request that books nothing.
    for (const other of [await newEnquiry({ state: "draft" }), await newEnquiry({ eventType: "venue-access" })]) {
      expect(await call("POST", "/bookings/viewings", asStaff(), { enquiryId: other, ...interval() }))
        .toMatchObject({ status: 422, body: { code: "NOT_A_BOOKING_ENQUIRY" } });
    }
    const viewings = await pool.query("SELECT count(*)::int AS n FROM bookings WHERE enquiry_id = $1 AND kind = 'viewing'", [enquiryId]);
    expect(viewings.rows[0]).toEqual({ n: 0 });
  });

  it("keeps a viewing a viewing: never given an event, never made from another booking", async () => {
    const enquiryId = await newEnquiry();
    const viewing = await call("POST", "/bookings/viewings", asStaff(), { enquiryId, ...interval() });
    expect(viewing.status).toBe(201);
    const viewingId = (viewing.body["data"] as { id: string }).id;
    const event = randomUUID();
    await pool.query("INSERT INTO events (id, venue_id, name, status) VALUES ($1, $2, 'Crawford wedding', 'draft')", [event, venue]);
    expect((await call("PATCH", `/bookings/${viewingId}`, asStaff(), { eventId: event })).status).toBe(400);
    expect(await sqlState("UPDATE bookings SET event_id = $2 WHERE id = $1", [viewingId, event])).toBe("23514");
    // The generic create refuses a viewing with an event too.
    expect((await call("POST", "/bookings", asStaff(), { venueId: venue, spaceId: hall, kind: "viewing", title: "Walk-in", eventId: event, ...interval() })).status).toBe(400);

    const prospect = await call("POST", "/bookings", asStaff(), { venueId: venue, spaceId: hall, kind: "prospect", title: "Maybe", ...interval() });
    expect(prospect.status).toBe(201);
    const prospectId = (prospect.body["data"] as { id: string }).id;
    for (const headers of [asStaff(), as("admin", venue, people.admin)]) {
      expect(await call("POST", `/bookings/${prospectId}/transition`, headers, { toState: "viewing" }))
        .toMatchObject({ status: 400, body: { code: "INVALID_TRANSITION" } });
    }
    // Nor does a viewing become a commitment, even by the admin's override.
    for (const toState of ["hold", "ink", "lost", "released"]) {
      expect(await call("POST", `/bookings/${viewingId}/transition`, as("admin", venue, people.admin), { toState }))
        .toMatchObject({ status: 400, body: { code: "INVALID_TRANSITION" } });
    }
    expect((await pool.query("SELECT kind, status, event_id FROM bookings WHERE id = $1", [viewingId])).rows[0])
      .toEqual({ kind: "viewing", status: "active", event_id: null });
  });

  it("records why a booking was lost, only on a lost booking", async () => {
    const make = async (): Promise<string> => {
      const res = await call("POST", "/bookings", asStaff(), { venueId: venue, spaceId: hall, kind: "prospect", title: "Maybe", ...interval() });
      expect(res.status).toBe(201);
      return (res.body["data"] as { id: string }).id;
    };
    const priced = await make();
    const lost = await call("POST", `/bookings/${priced}/transition`, asStaff(), { toState: "lost", lostReason: "price", note: "Our menu was over their budget." });
    expect(lost.status).toBe(200);
    expect(lost.body["data"]).toMatchObject({ status: "lost", lostReason: "price" });
    expect((await pool.query("SELECT lost_reason FROM bookings WHERE id = $1", [priced])).rows[0]).toEqual({ lost_reason: "price" });

    // Unsaid is still lost.
    const unsaid = await make();
    expect((await call("POST", `/bookings/${unsaid}/transition`, asStaff(), { toState: "lost" })).body["data"]).toMatchObject({ status: "lost", lostReason: null });

    // A reason belongs to a loss and to the list.
    const held = await make();
    expect((await call("POST", `/bookings/${held}/transition`, asStaff(), { toState: "hold", lostReason: "price" })).status).toBe(400);
    expect((await call("POST", `/bookings/${held}/transition`, asStaff(), { toState: "lost", lostReason: "weather" })).status).toBe(400);
    expect(await sqlState("UPDATE bookings SET lost_reason = 'price' WHERE id = $1", [held])).toBe("23514");

    // The admin's override back out of lost clears the reason with it.
    const reopened = await call("POST", `/bookings/${priced}/transition`, as("admin", venue, people.admin), { toState: "prospect" });
    expect(reopened.status).toBe(200);
    expect((await pool.query("SELECT status, lost_reason FROM bookings WHERE id = $1", [priced])).rows[0]).toEqual({ status: "active", lost_reason: null });
  });
});
