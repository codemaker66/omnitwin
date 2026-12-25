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
// address, each sending the plan they made on their own phone, or the
// website's own form, or the walkthrough's.
//
// The public enquiry form allowed ten an hour per network address, so the
// eleventh guest on one connection was refused whoever they were. Now each
// sender has ten an hour of their own: a plan sent with its claim secret (only
// the browser that made the plan was given it), or else one email address from
// one network address. One network address has sixty an hour, every sender
// together, whatever it sends, a signed-in token included. Only enquiries the
// limits take are counted, and posts of any kind are held to a hundred a
// minute before the body is read. A refusal says when the guest can send again
// and keeps nothing. These cases drive the route with the app's own error
// envelope and its own rate limiter (middleware/rate-limits.ts, as buildServer
// registers it), on PostgreSQL, which finds a plan by its id in any letter case.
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
    // One enquiry for each Send's key at a venue (migration 0120).
    await pool.query("ALTER TABLE enquiries ADD UNIQUE (venue_id, idempotency_key)");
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
  function sendPlan(
    address: string, configurationId: string, secret: string | null,
    { email = nextGuest(), headers = {} }: { readonly email?: string; readonly headers?: Record<string, string> } = {},
  ): Promise<LightMyRequestResponse> {
    return server.inject({
      method: "POST", url: "/public/enquiries", remoteAddress: address,
      headers: secret === null ? headers : { ...headers, "x-plan-claim-secret": secret },
      payload: { configurationId, email, eventType: "wedding", guestCount: 120 },
    });
  }

  /** An enquiry from the website's own form, which sends no plan; or the walkthrough's, which names no source. */
  function sendFromFrontDoor(address: string, email = nextGuest(), source: "website" | null = "website"): Promise<LightMyRequestResponse> {
    return server.inject({
      method: "POST", url: "/public/enquiries", remoteAddress: address,
      payload: { venueSlug: VENUE_SLUG, ...(source === null ? {} : { source }), email, eventType: "wedding" },
    });
  }

  /** A post the route cannot read: no venue, no plan, no email. */
  function sendNothing(address: string, headers: Record<string, string> = {}): Promise<LightMyRequestResponse> {
    return server.inject({ method: "POST", url: "/public/enquiries", remoteAddress: address, headers, payload: {} });
  }

  /** A post whose body is not JSON at all: refused before it is read, or answered 400 once it is. */
  function sendBroken(address: string): Promise<LightMyRequestResponse> {
    return server.inject({
      method: "POST", url: "/public/enquiries", remoteAddress: address,
      headers: { "content-type": "application/json" }, payload: "{\"email\": ",
    });
  }

  /** What a refusal said, the wait it named in seconds, and its details: the limit met, how many it takes and the
   *  wait, from which the web's forms say it in their own words (they cannot read Retry-After from another origin). */
  function refusal(response: LightMyRequestResponse | undefined): { statusCode: number; code: unknown; error: unknown; retryAfter: number; details: unknown } {
    if (response === undefined) throw new Error("no answer to read");
    const body = response.json<{ code?: unknown; error?: unknown; details?: unknown }>();
    return { statusCode: response.statusCode, code: body.code, error: body.error, retryAfter: Number(response.headers["retry-after"]), details: body.details };
  }

  /** How many answers had each status: { 201: 10, 429: 50 }. */
  function tally(responses: readonly LightMyRequestResponse[]): Record<number, number> {
    const counts: Record<number, number> = {};
    for (const response of responses) counts[response.statusCode] = (counts[response.statusCode] ?? 0) + 1;
    return counts;
  }

  async function keptFor(configurationIds: readonly string[]): Promise<number> {
    const { rows } = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM enquiries WHERE configuration_id = ANY($1::uuid[])", [configurationIds],
    );
    return rows[0]?.count ?? -1;
  }

  async function keptFrom(emails: readonly string[]): Promise<number> {
    const { rows } = await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM enquiries WHERE guest_email = ANY($1::text[])", [emails],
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

  it("takes eleven guests on one network from the website's form and the walkthrough, each with their own email address", async () => {
    const address = "198.51.100.12";
    const emails = Array.from({ length: 11 }, () => nextGuest());
    const statuses: number[] = [];
    for (const [n, email] of emails.entries()) statuses.push((await sendFromFrontDoor(address, email, n % 2 === 0 ? "website" : null)).statusCode);
    expect(statuses).toEqual(Array.from({ length: 11 }, () => 201));
    expect(await keptFrom(emails)).toBe(11);
  }, 60_000);

  it("takes sixty from one network in an hour, and refuses the sixty-first whoever sends it, a script's own plans included, saying when", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    const address = "198.51.100.60";
    const plans: Plan[] = [];
    for (let n = 0; n < 31; n += 1) plans.push(await madePlan());
    const answers: LightMyRequestResponse[] = [];
    for (const plan of plans.slice(0, 30)) answers.push(await sendPlan(address, plan.id, plan.secret));
    for (let n = 0; n < 30; n += 1) answers.push(await sendFromFrontDoor(address));
    expect(tally(answers)).toEqual({ 201: 60 });

    // Whoever sends the sixty-first, a plan proven by its own secret or the
    // website's form: the network's limit stops a script that made sixty plans
    // of its own as well.
    vi.setSystemTime(NOON + 20 * MINUTE_MS);
    const last = plans[30];
    if (last === undefined) throw new Error("no sixty-first plan");
    const networkFull = {
      statusCode: 429, code: "RATE_LIMITED", retryAfter: 40 * 60,
      error: "Many enquiries have been sent from this network in the last hour. You can send yours in 40 minutes.",
      details: { limit: "network", max: 60, retryAfterSeconds: 40 * 60 },
    };
    expect(refusal(await sendPlan(address, last.id, last.secret))).toEqual(networkFull);
    expect(refusal(await sendFromFrontDoor(address))).toEqual(networkFull);
    expect(await keptFor(plans.map((plan) => plan.id))).toBe(30);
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
      details: { limit: "plan", max: 10, retryAfterSeconds: 37 * 60 },
    });
    expect(await keptFor([mine.id])).toBe(10);
    // The guest beside them on the same network sends theirs.
    expect((await sendPlan(address, neighbour.id, neighbour.secret)).statusCode).toBe(201);

    // At the time it named, it is taken.
    vi.setSystemTime(NOON + HOUR_MS);
    expect((await sendPlan(address, mine.id, mine.secret)).statusCode).toBe(201);
    expect(await keptFor([mine.id])).toBe(11);
  }, 60_000);

  it("counts a Send repeated after a lost answer once, and still answers it when the hour is full", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    const address = "198.51.100.44";
    const mine = await madePlan();
    const email = nextGuest();
    const sendKey = { "idempotency-key": randomUUID() };
    const send = (key: Record<string, string>): Promise<LightMyRequestResponse> => sendPlan(address, mine.id, mine.secret, { email, headers: key });
    const first = await send(sendKey);
    for (let again = 0; again < 12; again += 1) expect((await send(sendKey)).json()).toEqual(first.json());
    expect(await keptFor([mine.id])).toBe(1);
    // Nine more of their own are the ten of the hour, and the eleventh is refused.
    for (let n = 0; n < 9; n += 1) expect((await send({ "idempotency-key": randomUUID() })).statusCode).toBe(201);
    expect((await send({ "idempotency-key": randomUUID() })).statusCode).toBe(429);
    // The one whose answer was lost is still answered with what it made.
    expect((await send(sendKey)).json()).toEqual(first.json());
    expect(await keptFor([mine.id])).toBe(10);
  }, 60_000);

  it("counts one plan once, however the letters of its id are written", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    const address = "198.51.100.13";
    const mine = await madePlan();
    // PostgreSQL finds the plan, and its stored secret, for every one of these.
    let mixed = "";
    for (let at = 0; at < mine.id.length; at += 1) mixed += at % 2 === 0 ? mine.id.charAt(at).toUpperCase() : mine.id.charAt(at);
    const spellings = [mine.id, mine.id.toUpperCase(), mixed];
    const statuses: number[] = [];
    for (let n = 0; n < 10; n += 1) statuses.push((await sendPlan(address, spellings[n % 3] ?? mine.id, mine.secret)).statusCode);
    expect(statuses).toEqual(Array.from({ length: 10 }, () => 201));
    vi.setSystemTime(NOON + 23 * MINUTE_MS);
    for (const spelling of [mine.id.toUpperCase(), mixed]) {
      expect(refusal(await sendPlan(address, spelling, mine.secret))).toEqual({
        statusCode: 429, code: "RATE_LIMITED", retryAfter: 37 * 60,
        error: "This plan has been sent 10 times in the last hour. You can send it again in 37 minutes.",
        details: { limit: "plan", max: 10, retryAfterSeconds: 37 * 60 },
      });
    }
    expect(await keptFor([mine.id])).toBe(10);
  }, 60_000);

  it("holds one email address on one network to ten when it proves no plan of its own, whatever it sends with, and leaves the rest of the network theirs", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    const address = "198.51.100.99";
    const one = nextGuest();
    const real = await madePlan();
    const other = await madePlan();
    const unprotected = await madePlan(false);
    const invented = (): string => randomBytes(32).toString("base64url");
    // An invented secret on a real plan, a real plan's secret on another
    // plan, a secret for a plan that holds none, no secret at all, a secret
    // too long to be one, and no plan.
    const attempts: (readonly [string, string | null] | null)[] = [
      [real.id, invented()], [other.id, real.secret], [unprotected.id, invented()], [real.id, null], [other.id, "x".repeat(300)], null,
    ];
    const statuses: number[] = [];
    for (let n = 0; n < 10; n += 1) {
      const attempt = attempts[n % attempts.length] ?? null;
      const answer = attempt === null ? await sendFromFrontDoor(address, one) : await sendPlan(address, attempt[0], attempt[1], { email: one });
      statuses.push(answer.statusCode);
    }
    expect(statuses).toEqual(Array.from({ length: 10 }, () => 201));

    vi.setSystemTime(NOON + 5 * MINUTE_MS);
    const emailFull = {
      statusCode: 429, code: "RATE_LIMITED", retryAfter: 55 * 60,
      error: "This email address has sent 10 enquiries in the last hour. You can send another in 55 minutes.",
      details: { limit: "email", max: 10, retryAfterSeconds: 55 * 60 },
    };
    expect(refusal(await sendPlan(address, other.id, invented(), { email: one.toUpperCase() }))).toEqual(emailFull);
    expect(refusal(await sendFromFrontDoor(address, one))).toEqual(emailFull);
    expect(await keptFrom([one])).toBe(10);
    // Everyone else on the network still sends, and the same address from another network is its own.
    const guest = await madePlan();
    expect((await sendPlan(address, guest.id, guest.secret)).statusCode).toBe(201);
    expect((await sendFromFrontDoor(address)).statusCode).toBe(201);
    expect((await sendFromFrontDoor("198.51.100.98", one)).statusCode).toBe(201);
  }, 60_000);

  it("holds a script cycling email addresses and invented secrets to the network's sixty", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    const address = "198.51.100.97";
    const target = await madePlan();
    const emails = Array.from({ length: 61 }, () => nextGuest());
    const answers: LightMyRequestResponse[] = [];
    for (const [n, email] of emails.entries()) {
      answers.push(n % 2 === 0
        ? await sendPlan(address, target.id, randomBytes(32).toString("base64url"), { email })
        : await sendFromFrontDoor(address, email));
    }
    expect(tally(answers)).toEqual({ 201: 60, 429: 1 });
    expect(refusal(answers[60])).toMatchObject({
      statusCode: 429, error: "Many enquiries have been sent from this network in the last hour. You can send yours in an hour.",
    });
    expect(await keptFrom(emails)).toBe(60);
  }, 120_000);

  it("leaves the network's sixty to everyone else when one guest presses Send again and again, or posts arrive that the route cannot read", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    const address = "198.51.100.40";
    const keen = await madePlan();
    const presses: LightMyRequestResponse[] = [];
    for (let n = 0; n < 60; n += 1) presses.push(await sendPlan(address, keen.id, keen.secret));
    expect(tally(presses)).toEqual({ 201: 10, 429: 50 });
    const unreadable: LightMyRequestResponse[] = [];
    for (let n = 0; n < 30; n += 1) unreadable.push(await sendNothing(address));
    expect(tally(unreadable)).toEqual({ 400: 30 });

    // The rest of the room, in the next few minutes: fifty more guests, each with their own plan.
    vi.setSystemTime(NOON + 2 * MINUTE_MS);
    const room: Plan[] = [];
    for (let n = 0; n < 51; n += 1) room.push(await madePlan());
    const sent: LightMyRequestResponse[] = [];
    for (const plan of room.slice(0, 50)) sent.push(await sendPlan(address, plan.id, plan.secret));
    expect(tally(sent)).toEqual({ 201: 50 });
    vi.setSystemTime(NOON + 3 * MINUTE_MS);
    const lastOfThem = room[50];
    if (lastOfThem === undefined) throw new Error("no fifty-first guest");
    expect(refusal(await sendPlan(address, lastOfThem.id, lastOfThem.secret))).toMatchObject({
      statusCode: 429, error: "Many enquiries have been sent from this network in the last hour. You can send yours in 57 minutes.",
    });
    expect(await keptFor([keen.id, ...room.map((plan) => plan.id)])).toBe(60);
  }, 120_000);

  it("refuses a flood of posts before reading them, and takes enquiries again once the minute it began in is over", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    const address = "198.51.100.41";
    const flood: LightMyRequestResponse[] = [];
    for (let n = 0; n < 100; n += 1) flood.push(await sendNothing(address));
    expect(tally(flood)).toEqual({ 400: 100 });
    // Refused before its body is read: one that is not even JSON is refused, not answered 400.
    expect(refusal(await sendBroken(address))).toMatchObject({ statusCode: 429, code: "RATE_LIMITED" });
    const guest = await madePlan();
    vi.setSystemTime(NOON + 20_000);
    expect(refusal(await sendPlan(address, guest.id, guest.secret))).toEqual({
      statusCode: 429, code: "RATE_LIMITED", retryAfter: 40,
      error: "Too many enquiries are coming from this network just now. You can send yours in a minute.",
      details: { limit: "posts", max: 100, retryAfterSeconds: 40 },
    });
    expect(await keptFor([guest.id])).toBe(0);
    vi.setSystemTime(NOON + MINUTE_MS);
    expect((await sendPlan(address, guest.id, guest.secret)).statusCode).toBe(201);
  }, 120_000);

  it("gives a signed-in token no allowance of its own on one network: not another sixty, nor another hundred posts a minute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    const address = "198.51.100.70";
    // A venue account's token, as sign-in accepts it. Once the app has
    // accepted it, its limiter counts that token's later requests by its user.
    const token = { authorization: `Bearer ${JSON.stringify({ id: randomUUID(), email: "test-only-token@example.test", role: "sales", venueId: VENUE })}` };
    const seen = await sendFromFrontDoor("198.51.100.71");
    const seenId = seen.json<{ data: { enquiryId: string } }>().data.enquiryId;
    expect((await server.inject({ method: "GET", url: `/enquiries/${seenId}`, remoteAddress: address, headers: token })).statusCode).toBe(200);

    const plans: Plan[] = [];
    for (let n = 0; n < 61; n += 1) plans.push(await madePlan());
    const answers: LightMyRequestResponse[] = [];
    for (const plan of plans.slice(0, 60)) answers.push(await sendPlan(address, plan.id, plan.secret));
    expect(tally(answers)).toEqual({ 201: 60 });
    const last = plans[60];
    if (last === undefined) throw new Error("no sixty-first plan");
    expect(refusal(await sendPlan(address, last.id, last.secret, { headers: token }))).toMatchObject({
      statusCode: 429, error: "Many enquiries have been sent from this network in the last hour. You can send yours in an hour.",
    });

    // The hundred posts a minute, on a network whose hour is not full: the
    // token brings no hundred of its own.
    const other = "198.51.100.72";
    const flood: LightMyRequestResponse[] = [];
    for (let n = 0; n < 100; n += 1) flood.push(await sendNothing(other));
    expect(tally(flood)).toEqual({ 400: 100 });
    expect(refusal(await sendNothing(other, token))).toMatchObject({
      statusCode: 429, error: "Too many enquiries are coming from this network just now. You can send yours in a minute.",
    });
  }, 120_000);

  it("names the hour's wait, not the minute's, when a network refused for its posts has also had its sixty", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    const address = "198.51.100.73";
    const sent: LightMyRequestResponse[] = [];
    for (let n = 0; n < 60; n += 1) sent.push(await sendFromFrontDoor(address));
    expect(tally(sent)).toEqual({ 201: 60 });
    vi.setSystemTime(NOON + 10 * MINUTE_MS);
    const flood: LightMyRequestResponse[] = [];
    for (let n = 0; n < 100; n += 1) flood.push(await sendNothing(address));
    expect(tally(flood)).toEqual({ 400: 100 });
    // In a minute the posts would be taken again, but no enquiry would be before 13:00.
    expect(refusal(await sendFromFrontDoor(address))).toEqual({
      statusCode: 429, code: "RATE_LIMITED", retryAfter: 50 * 60,
      error: "Many enquiries have been sent from this network in the last hour. You can send yours in 50 minutes.",
      details: { limit: "network", max: 60, retryAfterSeconds: 50 * 60 },
    });
  }, 120_000);

  // PostgreSQL refuses each of these itself, after the limits have taken it.
  it.each([
    ["with a character that cannot be stored", "198.51.100.74", "Ceilidh\u0000after dinner.", 400],
    ["the database failed to write", "198.51.100.75", "Ceilidh after dinner.", 500],
  ])("gives back the counts of an enquiry %s", async (_which, address, message, status) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOON);
    const one = nextGuest();
    if (status === 500) await pool.query(`ALTER TABLE enquiries ADD CONSTRAINT test_only_refused CHECK (guest_email <> '${one}') NOT VALID`);
    const unkept: number[] = [];
    try {
      for (let n = 0; n < 3; n += 1) {
        unkept.push((await server.inject({
          method: "POST", url: "/public/enquiries", remoteAddress: address,
          payload: { venueSlug: VENUE_SLUG, source: "website", email: one, eventType: "wedding", message },
        })).statusCode);
      }
    } finally {
      if (status === 500) await pool.query("ALTER TABLE enquiries DROP CONSTRAINT test_only_refused");
    }
    expect(unkept).toEqual([status, status, status]);
    expect(await keptFrom([one])).toBe(0);
    const statuses: number[] = [];
    for (let n = 0; n < 10; n += 1) statuses.push((await sendFromFrontDoor(address, one)).statusCode);
    expect(statuses).toEqual(Array.from({ length: 10 }, () => 201));
    expect(refusal(await sendFromFrontDoor(address, one))).toMatchObject({ statusCode: 429, code: "RATE_LIMITED" });
    expect(await keptFrom([one])).toBe(10);
  }, 120_000);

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
