import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDbConnection, type DatabaseConnection } from "../db/client.js";
import * as schema from "../db/schema.js";
import { registerConnectionBudget } from "../middleware/connection-budget.js";
import { registerErrorNormalizer } from "../middleware/error-normalizer.js";
import { competitorWatchRoutes } from "../routes/competitor-watch.js";
import { configurationReviewRoutes } from "../routes/configuration-reviews.js";
import { enquiryRoutes } from "../routes/enquiries.js";
import { threadRoutes } from "../routes/conversations.js";
import { eventRoutes } from "../routes/events.js";
import { reviewGateRoutes } from "../routes/evidence-runtime.js";
import { onboardingRoutes } from "../routes/onboarding.js";
import { proposalTemplateRoutes } from "../routes/proposal-templates.js";
import { publicEnquiryRoutes } from "../routes/public-enquiries.js";
import { referencePhotoRoutes } from "../routes/reference-photos.js";
import { requestRoutes } from "../routes/requests.js";
import { revenueScenarioRoutes } from "../routes/revenue-analytics.js";
import { rotaRoutes } from "../routes/rota.js";
import { supplierCoordinationRoutes } from "../routes/supplier-coordination.js";
import { venueTeamRoutes } from "../routes/venue-team.js";
import { isEmailDeliveryConfigured } from "../services/email.js";
import { insertBoundBookings } from "../services/event-binding.js";

// ---------------------------------------------------------------------------
// A move's notices while every database connection is in use (T-888). A
// review's approval, an enquiry's decision and a guest's enquiry commit, then
// tell people: the notices and emails need reads and writes of their own.
// Those are not what the person waits for, so they run beside the request
// (db/connection-wait.ts): the person is answered by the request's own
// deadline, and the notices go once a connection comes. Before, they took the
// person's limit: refused, they answered 503 for a move that stood (a retry
// was refused as already made), or were dropped. A team invitation's answer
// says whether its email went, so that send stays in the request; what it
// needs read for the email is read before the invitation is written. And a
// write whose answer is read back (a step on a request, a new event, a revenue
// scenario, a reference photo, a new order of photos, a supplier pack) reads it
// on its own connection before it commits: read after, it was refused, answered
// 503 for a write that stood, and sending it again stored it twice. An audited
// change (a platform administrator's change to a workspace project or its
// entitlement, a review gate's decision) writes its audit row in the change's
// own transaction: written after, it was refused, and the change stood without
// its row.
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
vi.mock("../services/email.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/email.js")>();
  return {
    ...actual,
    sendEmailAsync: email,
    // An enquiry's decision says what became of its email, so its email is waited for, not queued.
    sendEmail: (...args: Parameters<typeof actual.sendEmail>): ReturnType<typeof actual.sendEmail> => {
      if (!args[1].idempotencyKey.startsWith("enquiry-approved:")) return actual.sendEmail(...args);
      email(...args);
      return Promise.resolve(true);
    },
  };
});

// What the house bus is told (a message's announcement among it), recorded instead of sent.
const announcements = vi.hoisted(() => vi.fn<(logger: unknown, event: string, payload: object) => void>());
vi.mock("../observability/event-bus.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../observability/event-bus.js")>(),
  emit: announcements,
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

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return typeof value === "object" && value !== null && typeof Reflect.get(value, "then") === "function";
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
  const commit = { sent: false, atWriteOutsideATransaction: false };
  /** Queries sent on a connection while it still ran another, since the case began: a transaction's reads sent at once. */
  const atOnce = { queries: 0 };
  /** How many queries each connection of the API's pool is running. */
  const running = new WeakMap<object, number>();

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    fixturePool = new Pool({ connectionString: target, max: 2 });
    expect((await fixturePool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name)
      .toBe("venviewer_platform_test");
    connection = createDbConnection(target, { connectionWaitMs: 60_000, onConnectionWait: () => undefined });
    const lent: unknown = Reflect.get(connection.db, "$client");
    if (!(lent instanceof Pool)) throw new Error("The factory did not build pg's pool for this address");
    pool = lent;
    noteCommits(pool);
    server = Fastify({ logger: false, connectionTimeout: SOCKET_MS });
    registerErrorNormalizer(server);
    registerConnectionBudget(server, { socketTimeoutMs: SOCKET_MS, waitMs: WAIT_MS });
    await server.register(configurationReviewRoutes, { db: connection.db, prefix: "/configurations" });
    await server.register(enquiryRoutes, { db: connection.db, prefix: "/enquiries" });
    await server.register(publicEnquiryRoutes, { db: connection.db, prefix: "/public" });
    await server.register(venueTeamRoutes, { db: connection.db, prefix: "/venues/:venueId/team" });
    await server.register(requestRoutes, { db: connection.db, prefix: "/requests" });
    await server.register(eventRoutes, { db: connection.db, prefix: "/events" });
    await server.register(revenueScenarioRoutes, { db: connection.db, prefix: "/revenue-scenarios" });
    await server.register(referencePhotoRoutes, { db: connection.db, prefix: "/loadouts/:loadoutId/photos" });
    await server.register(threadRoutes, { db: connection.db, prefix: "/threads" });
    await server.register(rotaRoutes, { db: connection.db, prefix: "/venues/:venueId/rota" });
    await server.register(competitorWatchRoutes, { db: connection.db, prefix: "/venues/:venueId/competitor-watch" });
    await server.register(proposalTemplateRoutes, { db: connection.db, prefix: "/venues/:venueId/proposal-templates" });
    await server.register(supplierCoordinationRoutes, { db: connection.db, prefix: "/supplier-coordination" });
    await server.register(onboardingRoutes, { db: connection.db, prefix: "/onboarding" });
    await server.register(reviewGateRoutes, { db: connection.db, prefix: "/review-gates" });
    await server.ready();
  }, 60_000);

  beforeEach(() => {
    email.mockReset();
    commit.sent = false;
    commit.atWriteOutsideATransaction = false;
    atOnce.queries = 0;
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

  /** Every statement a pool sends goes through its client's query: a COMMIT is noted as it is sent. */
  function noteCommits(lending: Pool): void {
    lending.on("acquire", (client) => {
      if (Reflect.get(client, "commitNoted") === true) return;
      Reflect.set(client, "commitNoted", true);
      const query: unknown = Reflect.get(client, "query");
      if (typeof query !== "function") return;
      Reflect.set(client, "query", (...args: unknown[]): unknown => {
        const first = args[0];
        const text: unknown = typeof first === "string" ? first : typeof first === "object" && first !== null ? Reflect.get(first, "text") : undefined;
        if (typeof text === "string") {
          if (/^\s*begin\b/iu.test(text)) Reflect.set(client, "inTransaction", true);
          else if (/^\s*(?:commit|rollback)\b/iu.test(text)) Reflect.set(client, "inTransaction", false);
          if (/^\s*commit\b/iu.test(text)) commit.sent = true;
          // A write sent on its own commits by itself, with no COMMIT to see: for a case that asks, it counts as one.
          if (commit.atWriteOutsideATransaction && Reflect.get(client, "inTransaction") !== true && /^\s*(?:insert|update|delete)\b/iu.test(text)) {
            commit.sent = true;
          }
        }
        // A query sent while this connection still runs another: reads sent at once on a transaction, which pg
        // queues today and pg 9 refuses. (A one-shot query on the pool is sent with a callback and is not counted.)
        const before = running.get(client) ?? 0;
        if (before > 0) atOnce.queries += 1;
        const answer: unknown = Reflect.apply(query, client, args);
        if (isThenable(answer)) {
          running.set(client, before + 1);
          const done = (): void => { running.set(client, (running.get(client) ?? 1) - 1); };
          void answer.then(done, done);
        }
        return answer;
      });
    });
  }

  /** The venue's in-app notices so far. */
  async function noticesFor(venueId: string): Promise<number> {
    const rows = await drizzle(fixturePool, { schema }).select({ id: schema.eventPlanNotifications.id })
      .from(schema.eventPlanNotifications).where(eq(schema.eventPlanNotifications.venueId, venueId));
    return rows.length;
  }

  /** The keys of the emails handed on so far. */
  function keysSent(): (string | undefined)[] {
    return email.mock.calls.map(([, options]) => options.idempotencyKey);
  }

  /**
   * Holds every connection of the API's pool, and lends one at a time to the request's waits until its COMMIT is
   * sent, or until it has lent `lends`: the move is made, and from then on every connection is in use. `giveBack`
   * gives them all back; `lent` says how many were lent.
   */
  async function holdEveryConnection(holding: Pool = pool, lends = Number.POSITIVE_INFINITY): Promise<{
    readonly giveBack: () => Promise<void>; readonly lent: () => number;
  }> {
    const held: PoolClient[] = [];
    for (let n = 0; n < 10; n += 1) held.push(await holding.connect());
    let lending = true;
    let lent = 0;
    const lender = (async () => {
      while (lending) {
        if (!commit.sent && lent < lends && holding.waitingCount > 0) {
          const client = held.shift();
          if (client !== undefined) {
            lent += 1;
            client.release();
            // Taken back once the waiter is done with it: the pool hands it on in the order it was asked.
            held.push(await holding.connect());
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
      lent: () => lent,
    };
  }

  /**
   * Sends a request while every connection is held, lending at most `lends`, then gives them back: the answer, how
   * long it took, the keys sent by then, and how many connections were lent.
   */
  async function whileEveryConnectionIsInUse(send: () => Promise<LightMyRequestResponse>, lends = Number.POSITIVE_INFINITY): Promise<{
    readonly response: LightMyRequestResponse; readonly answeredMs: number; readonly sentByTheAnswer: number; readonly lent: number;
  }> {
    const holding = await holdEveryConnection(pool, lends);
    try {
      const startedAt = Date.now();
      const response = await send();
      return { response, answeredMs: Date.now() - startedAt, sentByTheAnswer: email.mock.calls.length, lent: holding.lent() };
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

  it("a guest's enquiry stored while every connection is in use is answered 201 by its deadline, and its notice and emails go once connections come back", async () => {
    const f = await fixture();
    const listed = process.env["TWIN_PUBLIC_VENUE_SLUGS"];
    process.env["TWIN_PUBLIC_VENUE_SLUGS"] = f.venueId;
    try {
      let noticesByTheAnswer = -1;
      const { response, answeredMs, sentByTheAnswer } = await whileEveryConnectionIsInUse(async () => {
        const answer = await server.inject({
          method: "POST", url: "/public/enquiries",
          payload: { venueSlug: f.venueId, email: "organiser@example.test", name: "TEST ONLY organiser", eventType: "Wedding" },
        });
        noticesByTheAnswer = await noticesFor(f.venueId);
        return answer;
      });
      const enquiryId = response.statusCode === 201 ? response.json<{ data: { enquiryId: string } }>().data.enquiryId : "";
      expect({ status: response.statusCode, sentByTheAnswer, noticesByTheAnswer, withinTheBudget: answeredMs < BUDGET_MS + 1_500 })
        .toEqual({ status: 201, sentByTheAnswer: 0, noticesByTheAnswer: 0, withinTheBudget: true });
      // Once the connections are back: the team's notice in the app, the guest's acknowledgement and the hallkeeper's email.
      await expect.poll(() => noticesFor(f.venueId), { timeout: 10_000 }).toBeGreaterThan(0);
      await expect.poll(() => keysSent(), { timeout: 10_000 }).toEqual(expect.arrayContaining([
        `enquiry-acknowledged:${enquiryId}`,
        `enquiry-new:${enquiryId}:${f.users.hallkeeper}`,
      ]));
      const [stored] = await drizzle(fixturePool, { schema }).select({ state: schema.enquiries.state }).from(schema.enquiries)
        .where(eq(schema.enquiries.id, enquiryId));
      expect(stored?.state).toBe("submitted");
    } finally {
      if (listed === undefined) delete process.env["TWIN_PUBLIC_VENUE_SLUGS"];
      else process.env["TWIN_PUBLIC_VENUE_SLUGS"] = listed;
    }
  }, 60_000);

  it("an invitation made while every connection is in use is answered 201 with its inviter's name, and is not told its email went", async () => {
    const f = await fixture();
    // An address of this run's own: an invitation still open for the same address at another venue would be refused.
    const email = `colleague-${randomUUID()}@example.test`;
    const { response, answeredMs } = await whileEveryConnectionIsInUse(() => server.inject({
      method: "POST", url: `/venues/${f.venueId}/team/invitations`, payload: { email, role: "staff" },
      headers: { authorization: token(f, "admin") },
    }));
    const answer = response.statusCode === 201
      ? response.json<{ data: { invitation: { email: string; invitedByName: string | null }; emailDelivery: string } }>().data
      : null;
    // The send is in the request, so the person is told it did not go: its record found no connection in time.
    expect({ status: response.statusCode, invitedByName: answer?.invitation.invitedByName, emailDelivery: answer?.emailDelivery,
      withinTheBudget: answeredMs < BUDGET_MS + 1_500 })
      .toEqual({ status: 201, invitedByName: "Admin", emailDelivery: isEmailDeliveryConfigured() ? "not_sent" : "not_configured", withinTheBudget: true });
    const open = await drizzle(fixturePool, { schema }).select({ status: schema.userInvitations.status }).from(schema.userInvitations)
      .where(and(eq(schema.userInvitations.venueId, f.venueId), eq(schema.userInvitations.email, email)));
    expect(open.map((row) => row.status)).toEqual(["pending"]);
  }, 60_000);

  /** The administrator, named, as a step on a request records who took it. */
  function namedAdmin(f: Fixture): string {
    return `Bearer ${JSON.stringify({ id: f.users.admin, email: " ", name: "Admin", role: "admin", platformRole: "none", venueId: f.venueId })}`;
  }

  /** A sending made while every connection is in use: answered as stored, within the request's deadline. */
  async function storedWhileEveryConnectionIsInUse(send: () => Promise<LightMyRequestResponse>, status: number): Promise<LightMyRequestResponse> {
    const { response, answeredMs } = await whileEveryConnectionIsInUse(send);
    expect({ status: response.statusCode, withinTheBudget: answeredMs < BUDGET_MS + 1_500 }).toEqual({ status, withinTheBudget: true });
    return response;
  }

  it("a step on a request taken while every connection is in use is answered 200 with its room, and is recorded once", async () => {
    const f = await fixture();
    const fixtures = drizzle(fixturePool, { schema });
    const requestId = randomUUID();
    await fixtures.insert(schema.requests).values({
      id: requestId, venueId: f.venueId, roomId: f.spaceId, kind: "access", urgency: "routine",
      requestedByUserId: f.users.staff, requestedByName: "Staff", requestedByRole: "staff", audienceRoles: ["admin"], idempotencyKey: randomUUID(),
    });
    const response = await storedWhileEveryConnectionIsInUse(() => server.inject({
      method: "PATCH", url: `/requests/${requestId}`, payload: { to: "acknowledged" }, headers: { authorization: namedAdmin(f) },
    }), 200);
    expect(response.json<{ data: { state: string; roomName: string | null } }>().data).toMatchObject({ state: "acknowledged", roomName: "TEST ONLY Room" });
    const steps = await fixtures.select({ toState: schema.requestStatusHistory.toState }).from(schema.requestStatusHistory)
      .where(eq(schema.requestStatusHistory.requestId, requestId));
    expect(steps.map((step) => step.toState)).toEqual(["acknowledged"]);
  }, 60_000);

  it("an event made while every connection is in use is answered 201 with its phases, and is stored once", async () => {
    const f = await fixture();
    const response = await storedWhileEveryConnectionIsInUse(() => server.inject({
      method: "POST", url: "/events", payload: { venueId: f.venueId, name: "TEST ONLY event" }, headers: { authorization: token(f, "admin") },
    }), 201);
    const graph = response.json<{ data: { event: { name: string }; phases: unknown[] } }>().data;
    expect(graph.event.name).toBe("TEST ONLY event");
    expect(graph.phases.length).toBeGreaterThan(0);
    const stored = await drizzle(fixturePool, { schema }).select({ id: schema.events.id }).from(schema.events).where(eq(schema.events.venueId, f.venueId));
    expect(stored).toHaveLength(1);
  }, 60_000);

  it("a marker move saved while every connection is in use is answered 200 with its phases, and its change-feed row is written once connections come back", async () => {
    const f = await fixture();
    const fixtures = drizzle(fixturePool, { schema });
    const startsAt = new Date("2027-03-12T18:30:00.000Z");
    const endsAt = new Date("2027-03-12T23:30:00.000Z");
    const [booking] = await insertBoundBookings(fixtures, [{
      venueId: f.venueId, spaceId: f.spaceId, kind: "ink", title: "TEST ONLY dinner", eventType: "wedding", createdBy: f.users.admin, startsAt, endsAt,
    }]);
    const eventId = booking?.eventId ?? null;
    if (booking === undefined || eventId === null) throw new Error("The booking was not bound to an event");
    const [arrival] = await fixtures.select().from(schema.eventPhases)
      .where(and(eq(schema.eventPhases.eventId, eventId), eq(schema.eventPhases.templateKey, "arrival")));
    if (arrival === undefined) throw new Error("The event was made without its arrival");
    const feedRows = async (): Promise<number> => (await fixtures.select({ id: schema.eventPlanChanges.id }).from(schema.eventPlanChanges)
      .where(and(eq(schema.eventPlanChanges.eventId, eventId), eq(schema.eventPlanChanges.sourceId, arrival.id)))).length;

    // The change feed names who made a change by their e-mail, so this person has one.
    const admin = `Bearer ${JSON.stringify({ id: f.users.admin, email: "admin@example.test", name: "Admin", role: "admin", platformRole: "none", venueId: f.venueId })}`;

    let rowsByTheAnswer = -1;
    const response = await storedWhileEveryConnectionIsInUse(async () => {
      const answer = await server.inject({
        method: "POST", url: `/events/${eventId}/phase-moves`, headers: { authorization: admin },
        payload: {
          booking: { id: booking.id, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), spaceId: f.spaceId },
          changes: [{
            phaseId: arrival.id,
            before: { startsAt: arrival.startsAt?.toISOString() ?? null, durationMinutes: arrival.durationMinutes, spaceId: arrival.spaceId },
            write: { startsAt: "2027-03-12T19:15:00.000Z", durationMinutes: 45, spaceId: f.spaceId },
          }],
        },
      });
      rowsByTheAnswer = await feedRows();
      return answer;
    }, 200);
    const moved = response.json<{ data: { phases: { id: string; durationMinutes: number }[] } }>().data.phases.find((phase) => phase.id === arrival.id);
    expect({ durationMinutes: moved?.durationMinutes, rowsByTheAnswer }).toEqual({ durationMinutes: 45, rowsByTheAnswer: 0 });
    await expect.poll(feedRows, { timeout: 10_000 }).toBe(1);
  }, 60_000);

  it("a revenue scenario made while every connection is in use is answered 201, and is stored once", async () => {
    const f = await fixture();
    const response = await storedWhileEveryConnectionIsInUse(() => server.inject({
      method: "POST", url: "/revenue-scenarios", payload: { venueId: f.venueId, name: "TEST ONLY scenario", estimatedRevenueMinor: 100_000 },
      headers: { authorization: token(f, "admin") },
    }), 201);
    expect(response.json<{ data: { scenario: { name: string } } }>().data.scenario.name).toBe("TEST ONLY scenario");
    const stored = await drizzle(fixturePool, { schema }).select({ id: schema.revenueScenarios.id }).from(schema.revenueScenarios)
      .where(eq(schema.revenueScenarios.venueId, f.venueId));
    expect(stored).toHaveLength(1);
  }, 60_000);

  /** A reference loadout in the fixture's room, with `photos` files uploaded to it. */
  async function loadoutWithFiles(f: Fixture, photos: number): Promise<{ readonly loadoutId: string; readonly fileIds: readonly string[] }> {
    const fixtures = drizzle(fixturePool, { schema });
    const loadoutId = randomUUID();
    await fixtures.insert(schema.referenceLoadouts).values({ id: loadoutId, spaceId: f.spaceId, venueId: f.venueId, name: "TEST ONLY loadout", createdBy: f.users.admin });
    const fileIds = Array.from({ length: photos }, () => randomUUID());
    await fixtures.insert(schema.files).values(fileIds.map((id) => ({
      id, fileKey: `test-only/${id}.jpg`, filename: "photo.jpg", contentType: "image/jpeg", context: "loadout", contextId: loadoutId, uploadedBy: f.users.admin,
    })));
    return { loadoutId, fileIds };
  }

  it("a reference photo added while every connection is in use is answered 201, and is added once", async () => {
    const f = await fixture();
    const { loadoutId, fileIds } = await loadoutWithFiles(f, 1);
    const response = await storedWhileEveryConnectionIsInUse(() => server.inject({
      method: "POST", url: `/loadouts/${loadoutId}/photos`, payload: { fileId: fileIds[0] }, headers: { authorization: token(f, "admin") },
    }), 201);
    expect(response.json<{ data: { fileId: string } }>().data.fileId).toBe(fileIds[0]);
    const stored = await drizzle(fixturePool, { schema }).select({ id: schema.referencePhotos.id }).from(schema.referencePhotos)
      .where(eq(schema.referencePhotos.loadoutId, loadoutId));
    expect(stored).toHaveLength(1);
  }, 60_000);

  it("reference photos put in a new order while every connection is in use are answered 200 in that order", async () => {
    const f = await fixture();
    const { loadoutId, fileIds } = await loadoutWithFiles(f, 2);
    const photoIds = [randomUUID(), randomUUID()];
    await drizzle(fixturePool, { schema }).insert(schema.referencePhotos).values(photoIds.map((id, index) => ({
      id, loadoutId, fileId: fileIds[index] ?? "", sortOrder: index,
    })));
    const reversed = [...photoIds].reverse();
    const response = await storedWhileEveryConnectionIsInUse(() => server.inject({
      method: "POST", url: `/loadouts/${loadoutId}/photos/reorder`, payload: { photoIds: reversed }, headers: { authorization: token(f, "admin") },
    }), 200);
    expect(response.json<{ data: { id: string }[] }>().data.map((photo) => photo.id)).toEqual(reversed);
  }, 60_000);

  it("a message sent while every connection is in use is answered 201 and announced once; its retry is a replay, never announced again", async () => {
    const f = await fixture();
    const threadId = randomUUID();
    // A staff thread about a person names that person (the threads_subject_ref rule).
    await drizzle(fixturePool, { schema }).insert(schema.threads).values({
      id: threadId, venueId: f.venueId, audience: "staff-private", subject: "person", subjectUserId: f.users.staff,
    });
    const idempotencyKey = randomUUID();
    const send = (): Promise<LightMyRequestResponse> => server.inject({
      method: "POST", url: `/threads/${threadId}/messages`, payload: { body: "TEST ONLY message", idempotencyKey }, headers: { authorization: namedAdmin(f) },
    });
    announcements.mockClear();
    const response = await storedWhileEveryConnectionIsInUse(send, 201);
    const messageId = response.json<{ data: { id: string } }>().data.id;
    const announced = (): number => announcements.mock.calls
      .filter(([, event, payload]) => event === "conversation.changed" && Reflect.get(payload, "messageId") === messageId).length;
    expect(announced()).toBe(1);
    expect((await send()).statusCode).toBe(200);
    expect(announced()).toBe(1);
    const stored = await drizzle(fixturePool, { schema }).select({ id: schema.messages.id }).from(schema.messages).where(eq(schema.messages.threadId, threadId));
    expect(stored).toHaveLength(1);
  }, 60_000);

  it("a person added to the rota while every connection is in use is answered 201, and is added once", async () => {
    const f = await fixture();
    // Written outside a transaction, the person would be committed by the insert alone: lending stops there.
    commit.atWriteOutsideATransaction = true;
    await storedWhileEveryConnectionIsInUse(() => server.inject({
      method: "POST", url: `/venues/${f.venueId}/rota/people`, headers: { authorization: token(f, "admin") },
      payload: {
        displayName: "TEST ONLY person", email: null, phone: null, employmentType: "casual", skills: [], barTrainedOn: null, turns18On: null,
        rightToWorkCheckedOn: null, rightToWorkExpiresOn: null, workingTimeOptOut: false, userId: null,
      },
    }), 201);
    const stored = await drizzle(fixturePool, { schema }).select({ id: schema.staffMembers.id }).from(schema.staffMembers)
      .where(eq(schema.staffMembers.venueId, f.venueId));
    expect(stored).toHaveLength(1);
  }, 60_000);

  it("a competitor's price recorded while every connection is in use is answered 201 with the watch, and is recorded once", async () => {
    const f = await fixture();
    commit.atWriteOutsideATransaction = true;
    const fixtures = drizzle(fixturePool, { schema });
    const competitorId = randomUUID();
    await fixtures.insert(schema.competitorVenues).values({
      id: competitorId, venueId: f.venueId, name: "TEST ONLY rival", tier: "primary", reason: "The same buyer.", reviewDueOn: "2027-12-01",
    });
    const response = await storedWhileEveryConnectionIsInUse(() => server.inject({
      method: "POST", url: `/venues/${f.venueId}/competitor-watch/${competitorId}/captures`, headers: { authorization: token(f, "admin") },
      payload: {
        sourceUrl: "https://files.example.org/prices.pdf", sourceKind: "brochure", seenOn: "2026-12-01", packageName: "TEST ONLY package",
        amountMinor: 13_000, priceBasis: "per_head", guests: 150, priceYear: 2027, includes: [], includesNote: null, vat: "not_stated",
        evidenceFileId: null, note: null, supersedesId: null,
      },
    }), 201);
    const answer = response.json<{ data: { id: string; watch: { competitors: { captures: { id: string }[] }[] } } }>().data;
    expect(answer.watch.competitors.flatMap((each) => each.captures.map((capture) => capture.id))).toEqual([answer.id]);
    const stored = await fixtures.select({ id: schema.competitorPriceCaptures.id }).from(schema.competitorPriceCaptures)
      .where(eq(schema.competitorPriceCaptures.competitorId, competitorId));
    expect(stored).toHaveLength(1);
  }, 60_000);

  it("a proposal template kept while every connection is in use is answered 201 as it reads, never refused as a name already taken", async () => {
    const f = await fixture();
    commit.atWriteOutsideATransaction = true;
    const response = await storedWhileEveryConnectionIsInUse(() => server.inject({
      method: "POST", url: `/venues/${f.venueId}/proposal-templates`, headers: { authorization: token(f, "admin") },
      payload: { name: "TEST ONLY template", spaceId: null, occasion: null, message: "Thank you for thinking of us.", lines: [] },
    }), 201);
    expect(response.json<{ data: { name: string } }>().data.name).toBe("TEST ONLY template");
    const stored = await drizzle(fixturePool, { schema }).select({ id: schema.proposalTemplates.id }).from(schema.proposalTemplates)
      .where(eq(schema.proposalTemplates.venueId, f.venueId));
    expect(stored).toHaveLength(1);
  }, 60_000);

  it("a rota shift changed while every connection is in use is answered 200 with the change, never as stale", async () => {
    const f = await fixture();
    const fixtures = drizzle(fixturePool, { schema });
    const shiftId = randomUUID();
    // Nobody on it yet: a person's working-time rules are not what this case is about.
    const startsAt = new Date(Date.now() + 3 * 24 * 3_600_000);
    await fixtures.insert(schema.rotaShifts).values({
      id: shiftId, venueId: f.venueId, staffMemberId: null, role: "setup", startsAt, endsAt: new Date(startsAt.getTime() + 4 * 3_600_000),
    });
    const response = await storedWhileEveryConnectionIsInUse(() => server.inject({
      method: "PATCH", url: `/venues/${f.venueId}/rota/shifts/${shiftId}`, payload: { expectedRevision: 1, note: "TEST ONLY changed" },
      headers: { authorization: token(f, "admin") },
    }), 200);
    expect(response.json<{ data: { note: string | null } }>().data.note).toBe("TEST ONLY changed");
    const [stored] = await fixtures.select({ revision: schema.rotaShifts.revision }).from(schema.rotaShifts).where(eq(schema.rotaShifts.id, shiftId));
    expect(stored?.revision).toBe(2);
  }, 60_000);

  it("an approval whose notices find no connection within the pool's own limit is answered 200, and the failure is logged once as review.notice_failed", async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    const f = await fixture();
    expect((await review(f, "planner", "submit")).statusCode).toBe(200);
    expect((await review(f, "staff", "start-review")).statusCode).toBe(200);
    await expect.poll(() => email.mock.calls.length, { timeout: 5_000 }).toBeGreaterThan(0);
    await sleep(200);
    commit.sent = false;
    // The same routes on a pool whose own limit is a second, so the notices' wait is refused within the case.
    const short = createDbConnection(target, { connectionWaitMs: 1_000, onConnectionWait: () => undefined });
    const shortPool: unknown = Reflect.get(short.db, "$client");
    if (!(shortPool instanceof Pool)) throw new Error("The factory did not build pg's pool for this address");
    noteCommits(shortPool);
    const lines: string[] = [];
    const app = Fastify({ logger: { level: "error", stream: { write: (line: string) => { lines.push(line); } } }, connectionTimeout: SOCKET_MS });
    registerErrorNormalizer(app);
    registerConnectionBudget(app, { socketTimeoutMs: SOCKET_MS, waitMs: WAIT_MS });
    await app.register(configurationReviewRoutes, { db: short.db, prefix: "/configurations" });
    await app.ready();
    try {
      const holding = await holdEveryConnection(shortPool);
      try {
        const response = await app.inject({
          method: "POST", url: `/configurations/${f.configId}/review/approve`, payload: {}, headers: { authorization: token(f, "staff") },
        });
        expect(response.statusCode).toBe(200);
        await expect.poll(() => lines.filter((line) => line.includes("\"review.notice_failed\"")).length, { timeout: 10_000 }).toBe(1);
      } finally {
        await holding.giveBack();
      }
    } finally {
      await app.close();
      await short.close();
    }
  }, 60_000);

  // --- A supplier pack: its answer read on its own transaction -------------------

  /** A compiled handoff pack of the fixture's layout, with no event (so its pass is given a date), and one instruction. */
  async function handoffWithInstruction(f: Fixture): Promise<{ readonly handoffPackId: string; readonly instructionId: string }> {
    const fixtures = drizzle(fixturePool, { schema });
    const sheetId = randomUUID(), handoffPackId = randomUUID(), instructionId = randomUUID();
    await fixtures.insert(schema.configurationSheetSnapshots).values({ id: sheetId, configurationId: f.configId, version: 1, payload: {}, sourceHash: "c".repeat(64) });
    await fixtures.insert(schema.handoffPacks).values({
      id: handoffPackId, configId: f.configId, snapshotId: sheetId, snapshotHash: "c".repeat(64), sourceLabel: "TEST ONLY approved plan", summary: "TEST ONLY handoff",
    });
    await fixtures.insert(schema.supplierInstructions).values({
      id: instructionId, handoffPackId, category: "florist", title: "TEST ONLY centrepieces", detail: "TEST ONLY twelve low arrangements.",
    });
    return { handoffPackId, instructionId };
  }

  function sendPack(f: Fixture, handoffPackId: string, instructionId: string): Promise<LightMyRequestResponse> {
    return server.inject({
      method: "POST", url: "/supplier-coordination/packs", headers: { authorization: token(f, "admin") },
      payload: { handoffPackId, supplierInstructionIds: [instructionId], title: "TEST ONLY pack", expiresAt: new Date(Date.now() + 7 * 24 * 3_600_000).toISOString() },
    });
  }

  /** The supplier packs made from a handoff pack so far. */
  async function packsFrom(handoffPackId: string): Promise<number> {
    const rows = await drizzle(fixturePool, { schema }).select({ id: schema.supplierCoordinationPacks.id }).from(schema.supplierCoordinationPacks)
      .where(eq(schema.supplierCoordinationPacks.handoffPackId, handoffPackId));
    return rows.length;
  }

  it("a supplier pack sent while every connection is in use is answered 201 with its bundle, read one query after another, and is stored once", async () => {
    const f = await fixture();
    const { handoffPackId, instructionId } = await handoffWithInstruction(f);
    const response = await storedWhileEveryConnectionIsInUse(() => sendPack(f, handoffPackId, instructionId), 201);
    const bundle = response.json<{ data: { pack: { status: string }; items: { supplierInstructionId: string | null }[]; shareTokens: unknown[] } }>().data;
    // A transaction is one connection, which runs one query at a time: none was sent while another ran.
    expect({ status: bundle.pack.status, items: bundle.items.map((item) => item.supplierInstructionId), shareTokens: bundle.shareTokens.length,
      queriesAtOnce: atOnce.queries, stored: await packsFrom(handoffPackId) })
      .toEqual({ status: "draft", items: [instructionId], shareTokens: 0, queriesAtOnce: 0, stored: 1 });
  }, 60_000);

  it("a supplier pack refused at any of its waits while every connection is in use, and sent again, is stored once", async () => {
    const f = await fixture();
    const { handoffPackId, instructionId } = await handoffWithInstruction(f);
    // Each round lends one connection more than the last, so the pack is refused at its first wait, then its second,
    // and so on, until it is answered. A person refused sends it again once connections come back. Once a round lends
    // fewer than it may, every wait it had was lent or came after the commit: the next would be the same.
    const rounds: { readonly lends: number; readonly first: number; readonly stored: number }[] = [];
    for (let lends = 0; lends <= 8; lends += 1) {
      commit.sent = false;
      const before = await packsFrom(handoffPackId);
      const { response: first, lent } = await whileEveryConnectionIsInUse(() => sendPack(f, handoffPackId, instructionId), lends);
      if (first.statusCode !== 201) expect((await sendPack(f, handoffPackId, instructionId)).statusCode).toBe(201);
      rounds.push({ lends, first: first.statusCode, stored: (await packsFrom(handoffPackId)) - before });
      if (first.statusCode === 201 || lent < lends) break;
    }
    // Refused, nothing of it stood, so sending it again stored it once; and the last round was answered.
    expect(rounds).toEqual(rounds.map(({ lends }, at) => ({ lends, first: at === rounds.length - 1 ? 201 : 503, stored: 1 })));
    expect(rounds.length).toBeGreaterThan(1);
  }, 60_000);

  // --- An audited change: its audit row in the change's own transaction ----------

  /** A workspace for the fixture's venue, with its onboarding project and its entitlement. */
  async function workspaceFor(f: Fixture): Promise<{ readonly workspaceId: string; readonly projectId: string; readonly entitlementId: string }> {
    const fixtures = drizzle(fixturePool, { schema });
    const organisationId = randomUUID(), workspaceId = randomUUID(), projectId = randomUUID(), entitlementId = randomUUID();
    await fixtures.insert(schema.organisations).values({ id: organisationId, name: "TEST ONLY organisation" });
    await fixtures.insert(schema.workspaces).values({ id: workspaceId, organisationId, primaryVenueId: f.venueId, name: "TEST ONLY workspace" });
    await fixtures.insert(schema.onboardingProjects).values({ id: projectId, workspaceId, venueId: f.venueId, currentStep: "TEST ONLY step" });
    await fixtures.insert(schema.workspaceEntitlements).values({ id: entitlementId, workspaceId, planKey: "test-only" });
    return { workspaceId, projectId, entitlementId };
  }

  /** The fixture's administrator as a platform administrator, who runs managed onboarding. */
  function platformAdmin(f: Fixture): string {
    return `Bearer ${JSON.stringify({ id: f.users.admin, email: " ", role: "admin", platformRole: "admin", venueId: null })}`;
  }

  /** The transactions that last wrote the rows a query finds, as PostgreSQL records them (xmin). */
  async function writtenBy(statement: string, id: string): Promise<string[]> {
    return (await fixturePool.query<{ xid: string }>(statement, [id])).rows.map((row) => row.xid);
  }

  /**
   * An audited change made while every connection is in use: what it was answered, whether it stands, its audit rows,
   * and whether one transaction wrote the change and its row. Written outside a transaction, the change would be
   * committed by its update alone: lending stops there.
   */
  async function auditedWhileEveryConnectionIsInUse(send: () => Promise<LightMyRequestResponse>, read: {
    readonly change: string; readonly rows: string; readonly id: string; readonly stands: () => Promise<boolean>;
  }): Promise<{ readonly status: number; readonly withinTheBudget: boolean; readonly stands: boolean; readonly auditRows: number; readonly oneTransaction: boolean }> {
    commit.atWriteOutsideATransaction = true;
    const { response, answeredMs } = await whileEveryConnectionIsInUse(send);
    const change = await writtenBy(read.change, read.id);
    const rows = await writtenBy(read.rows, read.id);
    return {
      status: response.statusCode, withinTheBudget: answeredMs < BUDGET_MS + 1_500, stands: await read.stands(),
      auditRows: rows.length, oneTransaction: rows.length > 0 && rows.every((xid) => change.includes(xid)),
    };
  }

  // One transaction writes both, so the two stand or fall together: the change never stands without its row, and
  // the row is never written for a change rolled back.
  const AUDITED = { status: 200, withinTheBudget: true, stands: true, auditRows: 1, oneTransaction: true };

  it("a platform administrator's change to a workspace project made while every connection is in use is answered 200, and its audit row is written in the change's own transaction", async () => {
    const f = await fixture();
    const { projectId } = await workspaceFor(f);
    expect(await auditedWhileEveryConnectionIsInUse(() => server.inject({
      method: "PATCH", url: `/onboarding/projects/${projectId}`, payload: { operatorReviewState: "approved" }, headers: { authorization: platformAdmin(f) },
    }), {
      change: "SELECT xmin::text AS xid FROM onboarding_projects WHERE id = $1",
      rows: "SELECT xmin::text AS xid FROM onboarding_audit_events WHERE project_id = $1 AND event_type = 'operator_review_updated'",
      id: projectId,
      stands: async () => (await drizzle(fixturePool, { schema }).select({ state: schema.onboardingProjects.operatorReviewState })
        .from(schema.onboardingProjects).where(eq(schema.onboardingProjects.id, projectId)))[0]?.state === "approved",
    })).toEqual(AUDITED);
  }, 60_000);

  it("a platform administrator's change to a workspace's entitlement made while every connection is in use is answered 200, and its audit row is written in the change's own transaction", async () => {
    const f = await fixture();
    const { workspaceId, entitlementId } = await workspaceFor(f);
    expect(await auditedWhileEveryConnectionIsInUse(() => server.inject({
      method: "PATCH", url: `/onboarding/entitlements/${entitlementId}/provider-verification`,
      payload: { billingProvider: "manual_invoice", providerVerificationStatus: "operator_review_required",
        providerCustomerRef: null, providerEntitlementRef: null, providerEvidenceRef: null, accessEnforced: false }, headers: { authorization: platformAdmin(f) },
    }), {
      change: "SELECT xmin::text AS xid FROM workspace_entitlements WHERE workspace_id = $1",
      rows: "SELECT xmin::text AS xid FROM onboarding_audit_events WHERE workspace_id = $1 AND event_type = 'provider_verification_updated'",
      id: workspaceId,
      stands: async () => (await drizzle(fixturePool, { schema }).select({ status: schema.workspaceEntitlements.providerVerificationStatus })
        .from(schema.workspaceEntitlements).where(eq(schema.workspaceEntitlements.id, entitlementId)))[0]?.status === "operator_review_required",
    })).toEqual(AUDITED);
  }, 60_000);

  it("a review gate's decision made while every connection is in use is answered 200, and its audit row is written in the decision's own transaction", async () => {
    const f = await fixture();
    const gateId = randomUUID();
    await drizzle(fixturePool, { schema }).insert(schema.reviewGates).values({
      id: gateId, configId: f.configId, targetType: "configuration", targetId: f.configId, gateType: "human_review_required",
      status: "open", title: "TEST ONLY gate", description: "TEST ONLY",
    });
    expect(await auditedWhileEveryConnectionIsInUse(() => server.inject({
      method: "POST", url: `/review-gates/${gateId}/decision`, payload: { status: "approved", note: "TEST ONLY approved" }, headers: { authorization: token(f, "staff") },
    }), {
      change: "SELECT xmin::text AS xid FROM review_gates WHERE id = $1",
      rows: "SELECT xmin::text AS xid FROM general_audit_log WHERE target_type = 'review_gate' AND target_id = $1::text AND action = 'review_gate.decision'",
      id: gateId,
      stands: async () => (await drizzle(fixturePool, { schema }).select({ status: schema.reviewGates.status })
        .from(schema.reviewGates).where(eq(schema.reviewGates.id, gateId)))[0]?.status === "approved",
    })).toEqual(AUDITED);
  }, 60_000);
});
