import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { and, asc, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";
import { workBesideSettled } from "../db/connection-wait.js";
import * as schema from "../db/schema.js";
import { apiLoggerOptions } from "../observability/health-redaction.js";
import { initSentry } from "../observability/sentry.js";
import { configurationReviewRoutes } from "../routes/configuration-reviews.js";

// ---------------------------------------------------------------------------
// A review email that cannot be rendered (whole-repository audit, December
// 2026: a template that failed to render on POST .../review/submit left a
// rejected promise nobody caught, and the API process ended for every venue).
//
// The review move is recorded and answered exactly as it would be with the
// email; the failure is logged once, at error level, by the email's key, and
// reported once to error monitoring under the same names, since a template
// that fails sends no email to anyone while every answer is a success; and no
// promise is left rejected with nobody to catch it. The route adds no address
// and none of the email's words of its own; an error's own text is written as
// the log's serializer leaves it, and the stand-in errors here quote none.
// Every review email goes through one helper, so the submission (one email
// per reviewer) and the approval (the planner's and each hallkeeper's) are
// both driven here, and an email that rendered but could not be handed on.
//
// With a log line that cannot be written, the report is the channel left, so
// it is made first and still reaches error monitoring.
//
// And an email whose text is still being made when the API stops for a release
// is waited for, as one that is being sent is (T-1088).
//
// The route runs on the migrated disposable platform database through the
// production logger; only the templates are made to fail, the send is a
// stand-in that records what it was handed, and the monitoring library is a
// stand-in, started as initSentry starts it, that records each report in
// place of sending it. Never reads DATABASE_URL or an env file.
// ---------------------------------------------------------------------------

const email = vi.hoisted(() => vi.fn<(message: unknown, options: { readonly idempotencyKey?: string }) => void>());
vi.mock("../services/email.js", () => ({ sendEmailAsync: email }));

/** The monitoring library, as initSentry starts it: each report is recorded, not sent. */
const sdk = vi.hoisted(() => ({
  captureException: vi.fn<(error: unknown, hint: { readonly tags: Readonly<Record<string, string>> }) => string>(() => "test-only-event"),
}));
vi.mock("@sentry/node", () => ({
  init: () => undefined,
  fastifyIntegration: () => ({ name: "Fastify" }),
  captureException: sdk.captureException,
}));

/** When on, the log cannot write an email failure's line: the stream throws, as a broken log would. */
const brokenLog = { on: false };

/** A template whose render fails, as an async template's does: a rejected promise. */
const unrendered = vi.hoisted(() => (template: string) => (): Promise<never> =>
  Promise.reject(new Error(`TEST ONLY: the ${template} email could not be rendered`)));
/** When set, the submission's text in place of its failure. */
const submitted = vi.hoisted((): { text: Promise<{ subject: string; html: string }> | null } => ({ text: null }));
vi.mock("../services/email-templates.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/email-templates.js")>(),
  configSubmitted: () => submitted.text ?? unrendered("submitted")(),
  configApproved: unrendered("approved"),
  hallkeeperNotified: unrendered("hallkeeper"),
}));

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Review email failure tests require the explicit disposable platform database");
  }
}

type Who = "planner" | "staff" | "hallkeeper";

interface Fixture {
  readonly configId: string;
  readonly venueId: string;
  readonly users: Readonly<Record<Who, string>>;
}

interface LogLine {
  readonly level: number;
  readonly msg?: string;
  readonly event?: string;
  readonly idempotencyKey?: string;
  readonly err?: { readonly message?: string };
  readonly [field: string]: unknown;
}

describe.skipIf(target === undefined)("a review email that cannot be rendered, on migrated PostgreSQL", () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;
  const logged: string[] = [];
  /** Every promise rejection the process saw with nobody to catch it. */
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown): void => { unhandled.push(reason); };

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    process.on("unhandledRejection", onUnhandled);
    pool = new Pool({ connectionString: target, max: 4, options: "-c statement_timeout=15000 -c lock_timeout=12000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name)
      .toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    await initSentry({ SENTRY_DSN: "http://public@127.0.0.1:9/1", NODE_ENV: "production", SENTRY_TRACES_SAMPLE_RATE: 0 });
    const options = apiLoggerOptions("production");
    if (options === false) throw new Error("production must log");
    server = Fastify({ logger: { ...options, stream: { write: (line: string) => {
      if (brokenLog.on && line.includes("\"email.render_failed\"")) throw new Error("TEST ONLY: the log line could not be written");
      logged.push(line);
    } } } });
    await server.register(configurationReviewRoutes, { db, prefix: "/configurations" });
    await server.ready();
  }, 60_000);

  beforeEach(() => {
    email.mockReset();
    sdk.captureException.mockClear();
    brokenLog.on = false;
    submitted.text = null;
    unhandled.length = 0;
  });

  afterAll(async () => {
    process.off("unhandledRejection", onUnhandled);
    await server?.close();
    await pool?.end();
  });

  async function fixture(): Promise<Fixture> {
    const venueId = randomUUID(), spaceId = randomUUID(), configId = randomUUID();
    const chairId = randomUUID();
    const users = { planner: randomUUID(), staff: randomUUID(), hallkeeper: randomUUID() };
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY review email venue", slug: venueId, address: "Disposable fixture" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Room", slug: "room", widthM: "20", lengthM: "20", heightM: "4",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    await db.insert(schema.users).values([
      { id: users.planner, name: "Planner", email: `${users.planner}@review-email.invalid`, role: "planner" },
      { id: users.staff, venueId, name: "Staff", email: `${users.staff}@review-email.invalid`, role: "staff" },
      { id: users.hallkeeper, venueId, name: "Hallkeeper", email: `${users.hallkeeper}@review-email.invalid`, role: "hallkeeper" },
    ]);
    await db.insert(schema.assetDefinitions).values({ id: chairId, name: "TEST ONLY chair", category: "chair",
      widthM: "0.5", depthM: "0.5", heightM: "0.9" });
    await db.insert(schema.configurations).values({ id: configId, venueId, spaceId, userId: users.planner,
      name: "TEST ONLY review email", slug: "review-email", layoutStyle: "custom" });
    await db.insert(schema.placedObjects).values({ id: randomUUID(), configurationId: configId, assetDefinitionId: chairId,
      positionX: "2", positionY: "0", positionZ: "2", coordinateWriteToken: randomUUID() });
    return { configId, venueId, users };
  }

  function review(f: Fixture, who: Who, action: string, payload: Record<string, unknown> = {}): Promise<LightMyRequestResponse> {
    return server.inject({ method: "POST", url: `/configurations/${f.configId}/review/${action}`, payload,
      headers: { authorization: `Bearer ${JSON.stringify({ id: f.users[who], email: `${f.users[who]}@review-email.invalid`,
        role: who, platformRole: "none", venueId: who === "planner" ? null : f.venueId })}` } });
  }

  async function history(f: Fixture): Promise<string[]> {
    const rows = await db.select().from(schema.configurationReviewHistory)
      .where(eq(schema.configurationReviewHistory.configurationId, f.configId))
      .orderBy(asc(schema.configurationReviewHistory.createdAt));
    return rows.map((row) => `${row.fromStatus}→${row.toStatus}`);
  }

  /** The error lines that say a review email could not be prepared, by its key. */
  function renderFailures(keys: readonly string[]): LogLine[] {
    return logged.map((line) => JSON.parse(line) as LogLine)
      .filter((line) => line.idempotencyKey !== undefined && keys.includes(line.idempotencyKey) && line.level >= 50);
  }

  /** Waits until the failures have been dealt with one way or the other: logged, or rejected with nobody to catch them. */
  async function settled(keys: readonly string[]): Promise<void> {
    await expect.poll(() => renderFailures(keys).length + unhandled.length, { timeout: 5000 }).toBeGreaterThanOrEqual(keys.length);
    // Then long enough for a second line or a late rejection to show.
    await new Promise((resolve) => { setTimeout(resolve, 150); });
  }

  /** Every report error monitoring was handed, by key: each error's text and its tags. */
  function reports(): { error: unknown; tags: Readonly<Record<string, string>> }[] {
    return sdk.captureException.mock.calls
      .map(([error, hint]) => ({ error: error instanceof Error ? error.message : error, tags: hint.tags }))
      .sort((a, b) => (a.tags["email.key"] ?? "").localeCompare(b.tags["email.key"] ?? ""));
  }

  /** The reports these failures should make, and no other: one each, under the event's name and the email's key. */
  function expectedReports(event: string, failures: Readonly<Record<string, string>>): { error: unknown; tags: Readonly<Record<string, string>> }[] {
    return Object.keys(failures).sort((a, b) => a.localeCompare(b))
      .map((key) => ({ error: failures[key], tags: { "email.event": event, "email.key": key } }));
  }

  /** Each key's failure, logged once and reported once under the event's name, and never left unhandled. */
  function expectReportedOnceEach(event: string, failures: Readonly<Record<string, string>>): void {
    const keys = Object.keys(failures);
    expect(unhandled, "a review email's failure was left as a rejection nobody caught").toEqual([]);
    expect(renderFailures(keys).map((line) => ({ level: line.level, event: line.event, key: line.idempotencyKey, error: line.err?.message })))
      .toEqual(keys.map((key) => ({ level: 50, event, key, error: failures[key] })));
    expect(reports(), "each failure is reported to error monitoring once, by its event and key, and nothing else is")
      .toEqual(expectedReports(event, failures));
    // The route writes no address of its own: not the recipients', not the
    // actor's (the stand-in errors quote none).
    expect(logged.join("\n"), "a log line holds an email address").not.toContain("@review-email.invalid");
  }

  /** What a stand-in template's failure says. */
  function unrenderedError(template: string): string {
    return `TEST ONLY: the ${template} email could not be rendered`;
  }

  /** The planner submits; the answer, and the key of the one reviewer's email, as the route keys it. */
  async function submit(f: Fixture): Promise<{ response: LightMyRequestResponse; key: string }> {
    const response = await review(f, "planner", "submit");
    expect(response.statusCode, response.body).toBe(200);
    const snapshotId = response.json<{ data: { snapshot: { id: string } } }>().data.snapshot.id;
    const [saved] = await db.select({ submittedAt: schema.configurations.submittedAt })
      .from(schema.configurations).where(eq(schema.configurations.id, f.configId));
    const submittedAt = saved?.submittedAt;
    if (submittedAt === null || submittedAt === undefined) throw new Error("The submission has no time");
    return { response, key: `config-submitted:${snapshotId}:${String(submittedAt.getTime())}:${f.users.staff}` };
  }

  it("a submission whose email cannot be rendered is submitted and answered as ever, and the failure is logged and reported once by its key", async () => {
    const f = await fixture();
    const { response, key } = await submit(f);

    expect(response.json<{ data: unknown }>().data).toMatchObject({
      created: true, reviewStatus: "submitted", notificationPolicy: "team_requested", snapshot: { version: 1 },
    });
    const [saved] = await db.select({ reviewStatus: schema.configurations.reviewStatus })
      .from(schema.configurations).where(eq(schema.configurations.id, f.configId));
    expect(saved?.reviewStatus).toBe("submitted");
    expect(await history(f)).toEqual(["draft→submitted"]);

    // The one reviewer's email, under the key it would have been sent with.
    await settled([key]);
    expectReportedOnceEach("email.render_failed", { [key]: unrenderedError("submitted") });
    expect(email).not.toHaveBeenCalled();
  });

  it("an approval whose emails cannot be rendered is approved and answered as ever, and each failure is logged and reported once by its key", async () => {
    const f = await fixture();
    const { key: submittedKey } = await submit(f);
    await settled([submittedKey]);
    expect((await review(f, "staff", "start-review")).statusCode).toBe(200);
    email.mockClear();
    sdk.captureException.mockClear();
    unhandled.length = 0;
    logged.length = 0;

    const response = await review(f, "staff", "approve");

    expect(response.statusCode, response.body).toBe(200);
    const answer = response.json<{ data: { reviewStatus: string; notificationPolicy: string; snapshot: { id: string; version: number } } }>().data;
    expect(answer).toMatchObject({ reviewStatus: "approved", notificationPolicy: "team_requested", snapshot: { version: 1 } });
    expect(await history(f)).toEqual(["draft→submitted", "submitted→under_review", "under_review→approved"]);

    // The planner's email and the hallkeeper's, each under its own key.
    const planner = `config-approved:${answer.snapshot.id}:${f.users.planner}`;
    const hallkeeper = `hallkeeper-notified:${answer.snapshot.id}:${f.users.hallkeeper}`;
    await settled([planner, hallkeeper]);
    expectReportedOnceEach("email.render_failed", { [planner]: unrenderedError("approved"), [hallkeeper]: unrenderedError("hallkeeper") });
    expect(email).not.toHaveBeenCalled();
  });

  it("a rejection whose email rendered but could not be handed on is answered as ever, and the failure is logged and reported apart", async () => {
    const f = await fixture();
    const { key: submittedKey } = await submit(f);
    await settled([submittedKey]);
    expect((await review(f, "staff", "start-review")).statusCode).toBe(200);
    sdk.captureException.mockClear();
    logged.length = 0;
    // The rejection's template renders (it is the real one); the send refuses it.
    email.mockImplementationOnce(() => { throw new Error("TEST ONLY: the email could not be queued"); });

    const response = await review(f, "staff", "reject", { note: "TEST ONLY not this layout" });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<{ data: unknown }>().data).toEqual({ reviewStatus: "rejected" });
    const [rejected] = await db.select({ id: schema.configurationReviewHistory.id }).from(schema.configurationReviewHistory)
      .where(and(eq(schema.configurationReviewHistory.configurationId, f.configId), eq(schema.configurationReviewHistory.toStatus, "rejected")));
    const key = `config-rejected:${rejected?.id ?? ""}:${f.users.planner}`;
    await settled([key]);
    expectReportedOnceEach("email.queue_failed", { [key]: "TEST ONLY: the email could not be queued" });
    expect(email.mock.calls.map(([, options]) => options.idempotencyKey)).toEqual([key]);
  });

  it("a review email's failure is still reported when its log line cannot be written", async () => {
    const f = await fixture();
    brokenLog.on = true;
    const { key } = await submit(f);

    // The report is the one channel left: it is made, once, and nothing is left unhandled.
    await expect.poll(() => sdk.captureException.mock.calls.length + unhandled.length, { timeout: 5000 }).toBeGreaterThanOrEqual(1);
    await new Promise((resolve) => { setTimeout(resolve, 150); });
    expect(unhandled, "a review email's failure was left as a rejection nobody caught").toEqual([]);
    expect(reports(), "the failure is reported to error monitoring once, by its event and key, and nothing else is")
      .toEqual(expectedReports("email.render_failed", { [key]: unrenderedError("submitted") }));
    expect(renderFailures([key]), "the broken log wrote the line after all").toEqual([]);
  });

  it("a review email whose text is still being made is waited for before the API's connections close", async () => {
    const f = await fixture();
    expect(await workBesideSettled(5_000), "an earlier case left work behind").toBe(true);
    let textIsMade = (): void => undefined;
    submitted.text = new Promise((resolve) => { textIsMade = () => { resolve({ subject: "TEST ONLY submitted", html: "<p>TEST ONLY</p>" }); }; });

    // The submission is answered while its email's text is being made. A release now closes the pool, which waits for this.
    const { key } = await submit(f);
    expect(email).not.toHaveBeenCalled();
    expect(await workBesideSettled(50), "nothing waits for the email, so a release would lose it").toBe(false);

    textIsMade();
    expect(await workBesideSettled(5_000)).toBe(true);
    expect(email.mock.calls.map(([, options]) => options.idempotencyKey)).toEqual([key]);
  });
});
