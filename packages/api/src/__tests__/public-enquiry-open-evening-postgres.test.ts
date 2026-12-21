import { createHash, randomBytes, randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { registerErrorNormalizer } from "../middleware/error-normalizer.js";
import { registerRateLimits } from "../middleware/rate-limits.js";
import { publicEnquiryRoutes } from "../routes/public-enquiries.js";
import { enquiryRoutes } from "../routes/enquiries.js";
import { __resetResendClientForTests } from "../services/email.js";

// ---------------------------------------------------------------------------
// An open evening on the venue's Wi-Fi (T-963): many guests, one network
// address, each sending the plan they made on their own phone.
//
// The public enquiry form allowed ten an hour per address, so the eleventh
// guest on one connection was refused whoever they were. Now a guest whose
// request carries the claim secret of the plan it sends (only the browser that
// made the plan was given it) has ten of their own, up to sixty from one
// network; everything else shares its network's ten, as before. A refusal says
// when the guest can send again and keeps nothing. These cases drive the route
// with the app's own error envelope and its own rate limiter
// (middleware/rate-limits.ts, as buildServer registers it).
//
// The team's email about a sent plan links the enquiry on the Enquiries desk,
// where the layout opens, behind the team's sign-in: never the plan's own
// address (/plan/:id opens and edits it for anyone holding it) and never a
// secret. Who can open what it links is read through the real enquiry route.
//
// Opt-in, isolated PostgreSQL only: a schema of this run's own on the route
// test database, dropped afterwards. Never consults DATABASE_URL or .env. Mail
// goes to a stand-in for the provider's client, so nothing leaves the process.
// ---------------------------------------------------------------------------

/** One message as the email service hands it to the provider. */
interface HandedToProvider {
  readonly to: string;
  readonly subject: string;
  readonly html: string;
}

const handed = vi.hoisted((): HandedToProvider[] => []);

vi.mock("resend", () => ({
  Resend: class {
    readonly emails = {
      send: (message: HandedToProvider) => {
        handed.push(message);
        return Promise.resolve({ data: { id: `test-only-${String(handed.length)}` }, error: null });
      },
    };
  },
}));

const testUrl = process.env["VENVIEWER_ROUTE_TEST_DATABASE_URL"];
if (testUrl !== undefined) {
  const parsed = new URL(testUrl);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)
    || parsed.hostname !== "127.0.0.1" || parsed.port !== "55476"
    || parsed.pathname !== "/venviewer_route_atomicity_test"
    || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("Open evening enquiry tests require their explicit isolated loopback database");
  }
}

const VENUE = "5e5e5e5e-0000-4000-8000-000000000001";
const OTHER_VENUE = "5e5e5e5e-0000-4000-8000-000000000002";
const ROOM = "5e5e5e5e-0000-4000-8000-000000000011";
const VENUE_SLUG = "test-only-open-evening-hall";
const FRONTEND = "https://venue.example.test";
const TEAM_INBOX = "test-only-sales@example.test";

/** The environment this suite sets, restored afterwards. */
const SET_HERE = ["TWIN_PUBLIC_VENUE_SLUGS", "RESEND_API_KEY", "ENQUIRY_FALLBACK_EMAIL", "FRONTEND_URL"] as const;

const NOON = Date.UTC(2026, 11, 20, 12, 0, 0);
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** What a plan's own browser holds: its id, and the secret it was given. */
interface Plan {
  readonly id: string;
  readonly secret: string;
}

describe.skipIf(testUrl === undefined)("an open evening: many guests on one network, through the app's own limiter", () => {
  let pool: Pool;
  let server: FastifyInstance;
  const fixtureSchema = `open_evening_${randomUUID().replaceAll("-", "")}`;
  const tables: PgTable[] = [
    schema.venues, schema.spaces, schema.configurations, schema.configurationClaimSecrets, schema.enquiries,
    schema.enquiryStatusHistory, schema.guestLeads, schema.users, schema.eventPlanNotifications, schema.emailSends,
    // A booking enquiry finds or makes its person in the People Book.
    schema.clientAccounts, schema.contacts, schema.contactPoints, schema.accountMemberships,
  ];
  const saved = new Map(SET_HERE.map((name) => [name, process.env[name]]));
  let sent = 0;
  /** The address the last enquiry sent here gave: each is its own. */
  let lastGuest = "";

  function nextGuest(): string {
    sent += 1;
    lastGuest = `test-only-guest-${String(sent)}@example.test`;
    return lastGuest;
  }

  beforeAll(async () => {
    process.env["TWIN_PUBLIC_VENUE_SLUGS"] = VENUE_SLUG;
    process.env["FRONTEND_URL"] = FRONTEND;
    delete process.env["ENQUIRY_FALLBACK_EMAIL"];
    // A test value: the provider's client above is a stand-in.
    process.env["RESEND_API_KEY"] = "re_test_only_not_a_key";
    __resetResendClientForTests();

    pool = new Pool({ connectionString: testUrl, application_name: fixtureSchema, max: 4, options: `-c search_path=${fixtureSchema}` });
    await pool.query(`CREATE SCHEMA "${fixtureSchema}"`);
    for (const table of tables) {
      const config = getTableConfig(table);
      const columns = config.columns.map((column) => {
        let defaultSql = "";
        if (column.name === "id") defaultSql = " primary key default gen_random_uuid()";
        else if (column.name === "created_at" || column.name === "updated_at") defaultSql = " default now()";
        else if (column.name === "revision") defaultSql = " default 1";
        return `"${column.name}" ${column.getSQLType()}${defaultSql}`;
      });
      await pool.query(`CREATE TABLE "${config.name}" (${columns.join(", ")})`);
    }
    // sendEmail dedupes on this constraint; without it a retry would send twice.
    await pool.query("ALTER TABLE email_sends ADD UNIQUE (idempotency_key)");
    await pool.query("INSERT INTO venues (id, name, slug, address) VALUES ($1, 'TEST ONLY Open Evening Hall', $2, 'Test only')", [VENUE, VENUE_SLUG]);
    await pool.query("INSERT INTO venues (id, name, slug, address) VALUES ($1, 'TEST ONLY Other Hall', 'test-only-other-hall', 'Test only')", [OTHER_VENUE]);
    await pool.query("INSERT INTO spaces (id, venue_id, name, slug, sort_order) VALUES ($1, $2, 'TEST ONLY Saloon', 'saloon', 0)", [ROOM, VENUE]);
    // The one person the venue's enquiries are emailed to.
    await pool.query("INSERT INTO users (id, email, name, role, venue_id) VALUES ($1, $2, 'TEST ONLY Sales', 'sales', $3)", [randomUUID(), TEAM_INBOX, VENUE]);

    const db = drizzle(pool, { schema });
    server = Fastify({ logger: false });
    registerErrorNormalizer(server);
    await registerRateLimits(server);
    await server.register(publicEnquiryRoutes, { db, prefix: "/public" });
    await server.register(enquiryRoutes, { db, prefix: "/enquiries" });
    await server.ready();
  }, 120_000);

  afterEach(() => { vi.useRealTimers(); });

  afterAll(async () => {
    try {
      if (pool !== undefined) await emailsSettled();
    } finally {
      for (const [name, value] of saved) {
        if (value === undefined) Reflect.deleteProperty(process.env, name);
        else process.env[name] = value;
      }
      __resetResendClientForTests();
      await server?.close();
      if (pool !== undefined) {
        // Only the schema this run made is removed.
        await pool.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
        await pool.end();
      }
    }
  }, 120_000);

  /** Every enquiry kept here has had its acknowledgement decided (the route queues its emails as it answers). */
  async function emailsSettled(): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const { rows } = await pool.query<{ waiting: number }>(
        `SELECT count(*)::int AS waiting FROM enquiries e
          WHERE NOT EXISTS (SELECT 1 FROM email_sends s
            WHERE s.idempotency_key = 'enquiry-acknowledged:' || e.id::text AND s.status <> 'pending')`,
      );
      if (rows[0]?.waiting === 0) return;
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    throw new Error("An email this suite queued never settled");
  }

  /** A guest plan as POST /public/configurations makes one: public, in the venue's room, its secret stored as a hash. */
  async function madePlan(withSecret = true): Promise<Plan> {
    const plan = { id: randomUUID(), secret: randomBytes(32).toString("base64url") };
    await pool.query(
      "INSERT INTO configurations (id, space_id, venue_id, user_id, name, is_public_preview) VALUES ($1, $2, $3, NULL, 'TEST ONLY plan', true)",
      [plan.id, ROOM, VENUE],
    );
    if (withSecret) {
      await pool.query("INSERT INTO configuration_claim_secrets (configuration_id, secret_hash) VALUES ($1, $2)",
        [plan.id, createHash("sha256").update(plan.secret, "utf8").digest("hex")]);
    }
    return plan;
  }

  /** An enquiry from the planner about one plan, from one network address, with whatever secret it presents. */
  function sendPlan(address: string, configurationId: string, secret: string | null): Promise<LightMyRequestResponse> {
    return server.inject({
      method: "POST", url: "/public/enquiries", remoteAddress: address,
      headers: secret === null ? {} : { "x-plan-claim-secret": secret },
      payload: { configurationId, email: nextGuest(), eventType: "wedding", guestCount: 120 },
    });
  }

  /** An enquiry from the venue's own form, which sends no plan. */
  function sendFromFrontDoor(address: string): Promise<LightMyRequestResponse> {
    return server.inject({
      method: "POST", url: "/public/enquiries", remoteAddress: address,
      payload: { venueSlug: VENUE_SLUG, source: "website", email: nextGuest(), eventType: "wedding" },
    });
  }

  /** What a refusal said, and the wait it named, in seconds. */
  function refusal(response: LightMyRequestResponse): { statusCode: number; code: unknown; error: unknown; retryAfter: number } {
    const body = response.json<{ code?: unknown; error?: unknown }>();
    return { statusCode: response.statusCode, code: body.code, error: body.error, retryAfter: Number(response.headers["retry-after"]) };
  }

  async function keptFor(configurationIds: readonly string[]): Promise<number> {
    const { rows } = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM enquiries WHERE configuration_id = ANY($1::uuid[])", [configurationIds],
    );
    return rows[0]?.count ?? -1;
  }

  it("takes eleven guests on one network, each sending the plan they made on their own phone", async () => {
    const address = "198.51.100.11";
    const plans: Plan[] = [];
    for (let n = 0; n < 11; n += 1) plans.push(await madePlan());
    const statuses: number[] = [];
    for (const plan of plans) statuses.push((await sendPlan(address, plan.id, plan.secret)).statusCode);
    expect(statuses).toEqual(Array.from({ length: 11 }, () => 201));
    expect(await keptFor(plans.map((plan) => plan.id))).toBe(11);
  }, 60_000);

  it("takes sixty from one network in an hour, and refuses the sixty-first, a script's plans included, saying when", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    const address = "198.51.100.60";
    const plans: Plan[] = [];
    for (let n = 0; n < 61; n += 1) plans.push(await madePlan());
    const statuses: number[] = [];
    for (const plan of plans.slice(0, 60)) statuses.push((await sendPlan(address, plan.id, plan.secret)).statusCode);
    expect({ refused: statuses.filter((status) => status !== 201).length }).toEqual({ refused: 0 });

    // Whoever sends the sixty-first, each plan proven by its own secret: the
    // network's limit stops a script that made sixty plans of its own as well.
    vi.setSystemTime(NOON + 20 * MINUTE_MS);
    const last = plans[60];
    if (last === undefined) throw new Error("no sixty-first plan");
    expect(refusal(await sendPlan(address, last.id, last.secret))).toEqual({
      statusCode: 429, code: "RATE_LIMITED", retryAfter: 40 * 60,
      error: "Many enquiries have been sent from this network in the last hour. You can send yours in 40 minutes.",
    });
    expect(await keptFor(plans.map((plan) => plan.id))).toBe(60);
    // Another network is its own.
    expect((await sendPlan("198.51.100.61", last.id, last.secret)).statusCode).toBe(201);
  }, 120_000);

  it("stops one guest at ten sends of their plan in an hour, says when they can send it again, and keeps nothing it refused", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    const address = "198.51.100.10";
    const mine = await madePlan();
    const neighbour = await madePlan();
    const statuses: number[] = [];
    for (let n = 0; n < 10; n += 1) statuses.push((await sendPlan(address, mine.id, mine.secret)).statusCode);
    expect(statuses).toEqual(Array.from({ length: 10 }, () => 201));

    vi.setSystemTime(NOON + 23 * MINUTE_MS);
    expect(refusal(await sendPlan(address, mine.id, mine.secret))).toEqual({
      statusCode: 429, code: "RATE_LIMITED", retryAfter: 37 * 60,
      error: "This plan has been sent 10 times in the last hour. You can send it again in 37 minutes.",
    });
    expect(await keptFor([mine.id])).toBe(10);
    // The guest beside them on the same network sends theirs.
    expect((await sendPlan(address, neighbour.id, neighbour.secret)).statusCode).toBe(201);

    // At the time it named, it is taken.
    vi.setSystemTime(NOON + HOUR_MS);
    expect((await sendPlan(address, mine.id, mine.secret)).statusCode).toBe(201);
    expect(await keptFor([mine.id])).toBe(11);
  }, 60_000);

  it("keeps a script cycling invented or borrowed secrets to its network's ten, and a guest with their own plan still sends", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    const address = "198.51.100.99";
    const real = await madePlan();
    const other = await madePlan();
    const unprotected = await madePlan(false);
    const invented = (): string => randomBytes(32).toString("base64url");
    // An invented secret on a real plan, a real plan's secret on another
    // plan, a secret for a plan that holds none, and no secret at all.
    const attempts: (readonly [string, string | null])[] = [
      [real.id, invented()], [other.id, real.secret], [unprotected.id, invented()], [real.id, null], [other.id, "x".repeat(300)],
    ];
    const statuses: number[] = [];
    for (let n = 0; n < 10; n += 1) {
      const [configurationId, secret] = attempts[n % attempts.length] ?? [real.id, null];
      statuses.push((await sendPlan(address, configurationId, secret)).statusCode);
    }
    expect(statuses).toEqual(Array.from({ length: 10 }, () => 201));

    vi.setSystemTime(NOON + 5 * MINUTE_MS);
    expect(refusal(await sendPlan(address, other.id, invented()))).toEqual({
      statusCode: 429, code: "RATE_LIMITED", retryAfter: 55 * 60,
      error: "Many enquiries have been sent from this network in the last hour. You can send yours in 55 minutes.",
    });
    const guest = await madePlan();
    expect((await sendPlan(address, guest.id, guest.secret)).statusCode).toBe(201);
  }, 60_000);

  it("keeps the venue's own form, which sends no plan, to its network's ten", async () => {
    const address = "198.51.100.20";
    const statuses: number[] = [];
    for (let n = 0; n < 10; n += 1) statuses.push((await sendFromFrontDoor(address)).statusCode);
    expect(statuses).toEqual(Array.from({ length: 10 }, () => 201));
    const refused = refusal(await sendFromFrontDoor(address));
    expect(refused).toMatchObject({ statusCode: 429, code: "RATE_LIMITED" });
    expect(refused.retryAfter).toBeGreaterThan(3500);
    expect(refused.error).toMatch(/^Many enquiries have been sent from this network in the last hour\. You can send yours in (an hour|\d+ minutes)\.$/u);
  }, 60_000);

  describe("the team's email about a sent plan", () => {
    /** The team's email about the enquiry a guest sent, as it was handed to the provider. */
    async function teamEmailFrom(guest: string): Promise<HandedToProvider> {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const found = handed.find((message) => message.to === TEAM_INBOX && message.html.includes(guest));
        if (found !== undefined) return found;
        await new Promise((resolve) => { setTimeout(resolve, 25); });
      }
      throw new Error("The team's email about this enquiry was never handed to the provider");
    }

    function linksIn(html: string): string[] {
      return [...html.matchAll(/href="([^"]*)"/gu)].map((match) => (match[1] ?? "").replaceAll("&amp;", "&"));
    }

    function words(html: string): string {
      return html.replace(/<style[\s\S]*?<\/style>/gu, " ").replace(/<[^>]+>/gu, " ").replace(/&nbsp;/gu, " ").replace(/\s+/gu, " ");
    }

    it("links the enquiry on the Enquiries desk, where the layout opens, and nothing that opens the plan without sign-in", async () => {
      const plan = await madePlan();
      const answer = await sendPlan("198.51.100.30", plan.id, plan.secret);
      expect(answer.statusCode).toBe(201);
      const enquiryId = answer.json<{ data: { enquiryId: string } }>().data.enquiryId;
      const email = await teamEmailFrom(lastGuest);

      expect(linksIn(email.html)).toEqual([`${FRONTEND}/dashboard?view=enquiries&enquiry=${enquiryId}`]);
      expect(email.html).not.toContain("/plan/");
      expect(email.html).not.toContain(plan.id);
      expect(email.html).not.toContain(plan.secret);
      expect(email.html).not.toMatch(/token|plan-view|secret/iu);
      expect(words(email.html)).toContain("They sent their layout with it. It opens from the enquiry.");
      expect(words(email.html)).toContain("Open the enquiry and layout");
      expect(words(email.html)).toContain("Opens in Venviewer. Sign in if you are asked.");
    }, 60_000);

    it("opens only behind a venue sign-in: the venue's team reads what it links; a guest or another venue's team does not", async () => {
      const plan = await madePlan();
      const answer = await sendPlan("198.51.100.31", plan.id, plan.secret);
      const enquiryId = answer.json<{ data: { enquiryId: string } }>().data.enquiryId;
      const url = `/enquiries/${enquiryId}`;
      const as = (role: string, venueId: string | null): { authorization: string } => ({
        authorization: `Bearer ${JSON.stringify({ id: randomUUID(), email: `test-only-${role}@example.test`, role, venueId })}`,
      });

      expect((await server.inject({ method: "GET", url })).statusCode).toBe(401);
      expect((await server.inject({ method: "GET", url, headers: as("sales", OTHER_VENUE) })).statusCode).toBe(403);
      expect((await server.inject({ method: "GET", url, headers: as("client", null) })).statusCode).toBe(403);
      for (const role of ["sales", "hallkeeper", "manager"]) {
        const opened = await server.inject({ method: "GET", url, headers: as(role, VENUE) });
        expect(opened.statusCode, role).toBe(200);
        expect(opened.json<{ data: { configurationId: string | null } }>().data.configurationId, role).toBe(plan.id);
      }
    }, 60_000);

    it("links an enquiry from the venue's own form the same way, without promising a layout", async () => {
      const answer = await sendFromFrontDoor("198.51.100.32");
      expect(answer.statusCode).toBe(201);
      const enquiryId = answer.json<{ data: { enquiryId: string } }>().data.enquiryId;
      const email = await teamEmailFrom(lastGuest);
      expect(linksIn(email.html)).toEqual([`${FRONTEND}/dashboard?view=enquiries&enquiry=${enquiryId}`]);
      expect(words(email.html)).toContain("Open the enquiry");
      expect(words(email.html)).not.toMatch(/layout/iu);
    }, 60_000);
  });
});
