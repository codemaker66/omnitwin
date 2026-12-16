import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDbConnection, type DatabaseConnection } from "../db/client.js";
import * as schema from "../db/schema.js";
import { registerConnectionBudget } from "../middleware/connection-budget.js";
import { registerErrorNormalizer } from "../middleware/error-normalizer.js";
import { configurationReviewRoutes } from "../routes/configuration-reviews.js";
import { enquiryRoutes } from "../routes/enquiries.js";

// ---------------------------------------------------------------------------
// A move's notices while every database connection is in use (T-888). A
// review's approval and an enquiry's decision commit, then tell people: the
// emails need reads of their own. Those reads are not what the person waits
// for, so they run beside the request (db/connection-wait.ts): the person is
// answered 200 by the request's own deadline, and the notices go once a
// connection comes. Before, the reads took the person's limit: refused, they
// answered 503 for a move that stood (a retry was refused as already made),
// or were dropped.
//
// The API's own pool, as its factory builds it, on the migrated disposable
// platform database, with the request's budget and the error handler as the
// API registers them, scaled down: a 6 s socket timeout and a 2 s wait, so a
// 4 s budget. Every connection is held; one at a time is lent to the move's
// waits until its COMMIT is sent, and none after, so the notices' reads find
// every connection in use. The emails are handed to a stand-in that records
// their keys. Never reads DATABASE_URL or an env file.
// ---------------------------------------------------------------------------

const email = vi.hoisted(() => vi.fn<(message: unknown, options: { readonly idempotencyKey?: string }) => void>());
vi.mock("../services/email.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/email.js")>(),
  sendEmailAsync: email,
}));

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("The notice tests require the explicit disposable platform database");
  }
}

const WAIT_MS = 2_000;
const SOCKET_MS = 3 * WAIT_MS;
const BUDGET_MS = SOCKET_MS - WAIT_MS;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

type Who = "planner" | "staff" | "hallkeeper" | "admin";

interface Fixture {
  readonly configId: string;
  readonly venueId: string;
  readonly spaceId: string;
  readonly users: Readonly<Record<Who, string>>;
}

describe.skipIf(target === undefined)("a move's notices while every database connection is in use, on migrated PostgreSQL", () => {
  let fixturePool: Pool;
  let connection: DatabaseConnection;
  let pool: Pool;
  let server: FastifyInstance;
  /** Set the moment the move's COMMIT is sent on the API's pool: from then on no connection is lent. */
  const commit = { sent: false };

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    fixturePool = new Pool({ connectionString: target, max: 2 });
    expect((await fixturePool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name)
      .toBe("venviewer_platform_test");
    connection = createDbConnection(target, { connectionWaitMs: 60_000, onConnectionWait: () => undefined });
    const lent: unknown = Reflect.get(connection.db, "$client");
    if (!(lent instanceof Pool)) throw new Error("The factory did not build pg's pool for this address");
    pool = lent;
    // Every statement the API's pool sends goes through its client's query: a COMMIT is noted as it is sent.
    pool.on("acquire", (client) => {
      if (Reflect.get(client, "commitNoted") === true) return;
      Reflect.set(client, "commitNoted", true);
      const query: unknown = Reflect.get(client, "query");
      if (typeof query !== "function") return;
      Reflect.set(client, "query", (...args: unknown[]): unknown => {
        const first = args[0];
        const text: unknown = typeof first === "string" ? first : typeof first === "object" && first !== null ? Reflect.get(first, "text") : undefined;
        if (typeof text === "string" && /^\s*commit\b/iu.test(text)) commit.sent = true;
        return Reflect.apply(query, client, args);
      });
    });
    server = Fastify({ logger: false, connectionTimeout: SOCKET_MS });
    registerErrorNormalizer(server);
    registerConnectionBudget(server, { socketTimeoutMs: SOCKET_MS, waitMs: WAIT_MS });
    await server.register(configurationReviewRoutes, { db: connection.db, prefix: "/configurations" });
    await server.register(enquiryRoutes, { db: connection.db, prefix: "/enquiries" });
    await server.ready();
  }, 60_000);

  beforeEach(() => {
    email.mockReset();
    commit.sent = false;
  });

  afterAll(async () => {
    await server?.close();
    await connection?.close();
    await fixturePool?.end();
  });

  async function fixture(): Promise<Fixture> {
    const fixtures = drizzle(fixturePool, { schema });
    const venueId = randomUUID(), spaceId = randomUUID(), configId = randomUUID(), chairId = randomUUID();
    const users = { planner: randomUUID(), staff: randomUUID(), hallkeeper: randomUUID(), admin: randomUUID() };
    await fixtures.insert(schema.venues).values({ id: venueId, name: "TEST ONLY notices venue", slug: venueId, address: "Disposable fixture" });
    await fixtures.insert(schema.spaces).values({ id: spaceId, venueId, name: "TEST ONLY Room", slug: "room", widthM: "20", lengthM: "20", heightM: "4",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    // No address: the stand-in sender records only each email's key.
    await fixtures.insert(schema.users).values([
      { id: users.planner, name: "Planner", email: `planner-${users.planner}`, role: "planner" },
      { id: users.staff, venueId, name: "Staff", email: `staff-${users.staff}`, role: "staff" },
      { id: users.hallkeeper, venueId, name: "Hallkeeper", email: `hallkeeper-${users.hallkeeper}`, role: "hallkeeper" },
      { id: users.admin, venueId, name: "Admin", email: `admin-${users.admin}`, role: "admin" },
    ]);
    await fixtures.insert(schema.assetDefinitions).values({ id: chairId, name: "TEST ONLY chair", category: "chair",
      widthM: "0.5", depthM: "0.5", heightM: "0.9" });
    await fixtures.insert(schema.configurations).values({ id: configId, venueId, spaceId, userId: users.planner,
      name: "TEST ONLY notices", slug: "notices", layoutStyle: "custom" });
    await fixtures.insert(schema.placedObjects).values({ id: randomUUID(), configurationId: configId, assetDefinitionId: chairId,
      positionX: "2", positionY: "0", positionZ: "2", coordinateWriteToken: randomUUID() });
    return { configId, venueId, spaceId, users };
  }

  function token(f: Fixture, who: Who): string {
    return `Bearer ${JSON.stringify({ id: f.users[who], email: " ", role: who, platformRole: "none", venueId: who === "planner" ? null : f.venueId })}`;
  }

  function review(f: Fixture, who: Who, action: string): Promise<LightMyRequestResponse> {
    return server.inject({ method: "POST", url: `/configurations/${f.configId}/review/${action}`, payload: {}, headers: { authorization: token(f, who) } });
  }

  /** The keys of the emails handed on so far. */
  function keysSent(): (string | undefined)[] {
    return email.mock.calls.map(([, options]) => options.idempotencyKey);
  }

  /**
   * Holds every connection of the API's pool, and lends one at a time to the request's waits until its COMMIT is
   * sent: the move is made, and from then on every connection is in use. `giveBack` gives them all back.
   */
  async function holdEveryConnection(): Promise<{ readonly giveBack: () => Promise<void> }> {
    const held: PoolClient[] = [];
    for (let n = 0; n < 10; n += 1) held.push(await pool.connect());
    let lending = true;
    const lender = (async () => {
      while (lending) {
        if (!commit.sent && pool.waitingCount > 0) {
          const client = held.shift();
          if (client !== undefined) {
            client.release();
            // Taken back once the waiter is done with it: the pool hands it on in the order it was asked.
            held.push(await pool.connect());
          }
        }
        await sleep(5);
      }
    })();
    return {
      giveBack: async () => {
        lending = false;
        await lender;
        for (const client of held.splice(0)) client.release();
      },
    };
  }

  /** Sends a request while every connection is held, then gives them back: the answer, how long it took, and the keys sent by then. */
  async function whileEveryConnectionIsInUse(send: () => Promise<LightMyRequestResponse>): Promise<{
    readonly response: LightMyRequestResponse; readonly answeredMs: number; readonly sentByTheAnswer: number;
  }> {
    const holding = await holdEveryConnection();
    try {
      const startedAt = Date.now();
      const response = await send();
      return { response, answeredMs: Date.now() - startedAt, sentByTheAnswer: email.mock.calls.length };
    } finally {
      await holding.giveBack();
    }
  }

  it("an approval made while every connection is in use is answered 200 by its deadline, and its emails go once connections come back", async () => {
    const f = await fixture();
    expect((await review(f, "planner", "submit")).statusCode).toBe(200);
    expect((await review(f, "staff", "start-review")).statusCode).toBe(200);
    // The submission's own email, before the approval is asked for.
    await expect.poll(() => email.mock.calls.length, { timeout: 5_000 }).toBeGreaterThan(0);
    await sleep(200);
    email.mockReset();
    commit.sent = false;

    const { response, answeredMs, sentByTheAnswer } = await whileEveryConnectionIsInUse(() => review(f, "staff", "approve"));
    const answer = response.statusCode === 200 ? response.json<{ data: { reviewStatus: string; snapshot: { id: string } } }>().data : null;
    expect({ status: response.statusCode, reviewStatus: answer?.reviewStatus, sentByTheAnswer, withinTheBudget: answeredMs < BUDGET_MS + 1_500 })
      .toEqual({ status: 200, reviewStatus: "approved", sentByTheAnswer: 0, withinTheBudget: true });
    // Once the connections are back: the planner's email and the hallkeeper's.
    const snapshotId = answer?.snapshot.id ?? "";
    await expect.poll(() => keysSent(), { timeout: 10_000 }).toEqual(expect.arrayContaining([
      `config-approved:${snapshotId}:${f.users.planner}`,
      `hallkeeper-notified:${snapshotId}:${f.users.hallkeeper}`,
    ]));
    const history = await drizzle(fixturePool, { schema }).select().from(schema.configurationReviewHistory)
      .where(eq(schema.configurationReviewHistory.configurationId, f.configId))
      .orderBy(asc(schema.configurationReviewHistory.createdAt));
    expect(history.map((row) => `${row.fromStatus}→${row.toStatus}`)).toEqual(["draft→submitted", "submitted→under_review", "under_review→approved"]);
  }, 60_000);

  it("an enquiry's decision made while every connection is in use is answered 200 by its deadline, and the guest's email goes once connections come back", async () => {
    const f = await fixture();
    const enquiryId = randomUUID();
    await drizzle(fixturePool, { schema }).insert(schema.enquiries).values({
      id: enquiryId, venueId: f.venueId, spaceId: f.spaceId, state: "under_review", name: "TEST ONLY guest", email: `guest-${enquiryId}`,
    });

    const { response, answeredMs, sentByTheAnswer } = await whileEveryConnectionIsInUse(() => server.inject({
      method: "POST", url: `/enquiries/${enquiryId}/transition`, payload: { status: "approved", from: "under_review" },
      headers: { authorization: token(f, "admin") },
    }));
    expect({ status: response.statusCode, sentByTheAnswer, withinTheBudget: answeredMs < BUDGET_MS + 1_500 })
      .toEqual({ status: 200, sentByTheAnswer: 0, withinTheBudget: true });
    await expect.poll(() => keysSent(), { timeout: 10_000 }).toEqual([`enquiry-approved:${enquiryId}`]);
    const [stored] = await drizzle(fixturePool, { schema }).select({ state: schema.enquiries.state }).from(schema.enquiries)
      .where(eq(schema.enquiries.id, enquiryId));
    expect(stored?.state).toBe("approved");
  }, 60_000);
});
