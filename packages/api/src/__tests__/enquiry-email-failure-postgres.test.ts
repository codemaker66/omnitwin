import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { apiLoggerOptions } from "../observability/health-redaction.js";
import { initSentry } from "../observability/sentry.js";
import { enquiryRoutes } from "../routes/enquiries.js";
import { enquiryRepliesRoutes } from "../routes/enquiry-replies.js";
import { publicEnquiryRoutes } from "../routes/public-enquiries.js";
import { __resetResendClientForTests } from "../services/email.js";

// ---------------------------------------------------------------------------
// An enquiry email that cannot be rendered (whole-repository audit, December
// 2026). The guest's acknowledgement was rendered, and awaited, after the
// enquiry and its notice were stored: a render that failed answered the guest
// 500 although their enquiry was kept, so a second Send stored it twice. The
// team's email and the venue's decision email to the guest were awaited the
// same way, after their writes.
//
// An email is not what the request is for. Its failure is logged once, by the
// enquiry, and reported once to error monitoring under the same names, since
// a template that fails sends that email to nobody while every answer is a
// success; the request is answered as it would be with the email: the
// enquiry is kept and answered 201, the decision recorded and answered 200,
// and every other email still goes. The routes log none of the guest's
// details of their own; an error's own text is written as the log's
// serializer leaves it, and the stand-in errors here quote none. A report
// that itself fails changes nothing: the enquiry is still answered 201.
//
// The routes run on the migrated database with the real email service and the
// production logger; one template (or the team's in-app notice) at a time is made to fail, the mail
// provider's client is a stand-in, and the monitoring library is a stand-in,
// started as initSentry starts it, that records each report in place of
// sending it. Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL
// or .env.
// ---------------------------------------------------------------------------

/** The monitoring library, as initSentry starts it: each report is recorded, not sent. */
const sdk = vi.hoisted(() => ({
  captureException: vi.fn<(error: unknown, hint: { readonly tags: Readonly<Record<string, string>> }) => string>(() => "test-only-event"),
}));
vi.mock("@sentry/node", () => ({
  init: () => undefined,
  fastifyIntegration: () => ({ name: "Fastify" }),
  captureException: sdk.captureException,
}));

/** The templates this suite makes fail, by the name the error gives; and those
 *  whose failure (a template's, or the in-app notice's, as "notice") is an
 *  error that cannot even be read (its message getter throws, so the log's
 *  error serializer throws on it). */
const failing = vi.hoisted(() => ({
  named: new Set<string>(),
  unreadable: new Set<string>(),
  unreadableError(): Error {
    const error = new Error("TEST ONLY");
    Object.defineProperty(error, "message", { get(): string { throw new Error("TEST ONLY: this error cannot be read"); } });
    return error;
  },
}));

vi.mock("../services/email-templates.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/email-templates.js")>();
  function failable<A extends unknown[], R>(name: string, render: (...args: A) => Promise<R>): (...args: A) => Promise<R> {
    return (...args: A) => failing.unreadable.has(name) ? Promise.reject(failing.unreadableError())
      : failing.named.has(name) ? Promise.reject(new Error(`TEST ONLY: the ${name} email could not be rendered`))
        : render(...args);
  }
  return {
    ...actual,
    enquiryAcknowledgement: failable("acknowledgement", actual.enquiryAcknowledgement),
    newEnquiryNotification: failable("team", actual.newEnquiryNotification),
    // This venue has nobody to email but the fallback address, whose email it is.
    enquiryNobodyIsToldOf: failable("team", actual.enquiryNobodyIsToldOf),
    enquiryApproved: failable("approved", actual.enquiryApproved),
    enquiryRejected: failable("rejected", actual.enquiryRejected),
  };
});

/** The in-app notice for the venue's team: the real one, unless "notice" is set to fail with an unreadable error. */
vi.mock("../services/commercial-notifications.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/commercial-notifications.js")>();
  return {
    ...actual,
    notifyCommercialTeam: (...args: Parameters<typeof actual.notifyCommercialTeam>): ReturnType<typeof actual.notifyCommercialTeam> =>
      failing.unreadable.has("notice") ? Promise.reject(failing.unreadableError()) : actual.notifyCommercialTeam(...args),
  };
});

vi.mock("resend", () => ({
  Resend: class {
    readonly emails = {
      send: () => Promise.resolve({ data: { id: `test-only-${randomUUID()}` }, error: null }),
    };
  },
}));

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Enquiry email failure tests require the explicit disposable platform database");
  }
}

/** The environment this suite sets, restored afterwards. */
const SET_HERE = ["TWIN_PUBLIC_VENUE_SLUGS", "RESEND_API_KEY", "ENQUIRY_FALLBACK_EMAIL"] as const;

/** When set, the public route's read of its venue's name fails as it runs, as a passing database error would. */
const venueNameRead = { fails: false };

/**
 * The database the public route is given: the real one, except that while
 * `venueNameRead.fails` is set, a select of a venue's name alone (the read the
 * route makes after the enquiry is stored, and no other) is refused when it
 * runs. Every other call is the real database's own.
 */
function withFailingVenueNameRead<T extends object>(db: T): T {
  return new Proxy(db, {
    get(target, property, receiver): unknown {
      const value: unknown = Reflect.get(target, property, receiver);
      if (property !== "select" || typeof value !== "function") return value;
      const select = value as (fields?: Readonly<Record<string, unknown>>) => unknown;
      return (fields?: Readonly<Record<string, unknown>>): unknown => {
        const venueNameAlone = fields !== undefined && Object.keys(fields).length === 1 && fields["name"] === schema.venues.name;
        if (!venueNameRead.fails || !venueNameAlone) return select.call(target, fields);
        return { from: () => ({ where: () => ({
          limit: () => Promise.reject(new Error("TEST ONLY: the venue's name could not be read")),
        }) }) };
      };
    },
  });
}

interface LogLine {
  readonly level: number;
  readonly msg?: string;
  readonly event?: string;
  readonly enquiryId?: string;
  readonly venueId?: string;
  readonly err?: { readonly message?: string };
  readonly [field: string]: unknown;
}

describe.skipIf(target === undefined)("an enquiry email that cannot be rendered, on the migrated disposable database", () => {
  let pool: Pool;
  let server: FastifyInstance;
  const venue = randomUUID();
  const room = randomUUID();
  const staff = randomUUID();
  // Guest leads and people are found by email, so each address is this run's own.
  const run = randomUUID().slice(0, 8);
  const team = `test-only-email-failure-team-${run}@example.test`;
  const saved = new Map(SET_HERE.map((name) => [name, process.env[name]]));
  const logged: string[] = [];

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, max: 4, options: "-c statement_timeout=30000 -c lock_timeout=20000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    await pool.query(
      "INSERT INTO venues (id, name, slug, address) VALUES ($1::uuid, 'TEST ONLY Email Failure Hall', $1::text, 'Test only')",
      [venue],
    );
    await pool.query(
      `INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline, sort_order)
       VALUES ($1, $2, 'TEST ONLY Saloon', 'saloon', 10, 10, 3, '[]', 0)`,
      [room, venue],
    );
    await pool.query(
      "INSERT INTO users (id, venue_id, name, email, role) VALUES ($1, $2, 'TEST ONLY Staff', $3, 'staff')",
      [staff, venue, `test-only-email-failure-staff-${run}@example.test`],
    );
    // The venue publishes its walkthrough (its slug is its id), and has no
    // one to email but the fallback address, which is this suite's own.
    process.env["TWIN_PUBLIC_VENUE_SLUGS"] = venue;
    process.env["ENQUIRY_FALLBACK_EMAIL"] = team;
    // A test value: the provider's client above is a stand-in, so nothing leaves the process.
    process.env["RESEND_API_KEY"] = "re_test_only_not_a_key";
    __resetResendClientForTests();

    const db = drizzle(pool, { schema });
    await initSentry({ SENTRY_DSN: "http://public@127.0.0.1:9/1", NODE_ENV: "production", SENTRY_TRACES_SAMPLE_RATE: 0 });
    const options = apiLoggerOptions("production");
    if (options === false) throw new Error("production must log");
    server = Fastify({ logger: { ...options, stream: { write: (line: string) => { logged.push(line); } } } });
    await server.register(publicEnquiryRoutes, { db: withFailingVenueNameRead(db), prefix: "/public" });
    await server.register(enquiryRoutes, { db, prefix: "/enquiries" });
    await server.register(enquiryRepliesRoutes, { db, prefix: "/enquiries" });
    await server.ready();
  }, 120_000);

  beforeEach(() => {
    failing.named.clear();
    failing.unreadable.clear();
    venueNameRead.fails = false;
    sdk.captureException.mockReset();
    sdk.captureException.mockImplementation(() => "test-only-event");
  });

  afterAll(async () => {
    try {
      if (pool !== undefined) await sendsSettled();
    } finally {
      for (const [name, value] of saved) {
        if (value === undefined) Reflect.deleteProperty(process.env, name);
        else process.env[name] = value;
      }
      __resetResendClientForTests();
      await server?.close();
      await pool?.end();
    }
  }, 60_000);

  /** Every email this suite's enquiries queued has been decided and recorded
   *  (the routes queue them after answering). */
  async function sendsSettled(): Promise<void> {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const { rows } = await pool.query<{ waiting: number }>(
        `SELECT count(*)::int AS waiting FROM email_sends s JOIN enquiries e
           ON s.idempotency_key LIKE 'enquiry-%' || e.id::text || '%'
         WHERE e.venue_id = $1::uuid AND s.status = 'pending'`,
        [venue],
      );
      if (rows[0]?.waiting === 0) return;
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    throw new Error("An email this suite queued never settled");
  }

  /** What became of each email recorded for an enquiry, once all are decided. */
  async function emailsOf(enquiryId: string): Promise<Record<string, string>> {
    await sendsSettled();
    const { rows } = await pool.query<{ idempotency_key: string; status: string }>(
      "SELECT idempotency_key, status FROM email_sends WHERE idempotency_key LIKE 'enquiry-%' || $1 || '%' ORDER BY idempotency_key",
      [enquiryId],
    );
    return Object.fromEntries(rows.map((row) => [row.idempotency_key.replace(enquiryId, "(id)"), row.status]));
  }

  /**
   * The emails recorded for an enquiry are exactly these. A send is queued
   * on a turn after the answer, and on a busy machine much later, so they are
   * waited for until they are what the case expects; then, after a pause,
   * read again, so one recorded late (or one that should never have been,
   * where none is expected) is still seen.
   */
  async function expectEmailsOf(enquiryId: string, expected: Readonly<Record<string, string>>): Promise<void> {
    await expect.poll(() => emailsOf(enquiryId), { timeout: 20_000, interval: 200 }).toEqual(expected);
    await new Promise((resolve) => { setTimeout(resolve, 400); });
    expect(await emailsOf(enquiryId)).toEqual(expected);
  }

  /** What a guest fills in on the front door, as the form posts it. */
  function asked(label: string): Record<string, string | number> {
    return {
      venueSlug: venue,
      source: "website",
      email: `test-only-email-failure-${label}-${run}@example.test`,
      name: `TEST ONLY ${label} Guest`,
      phone: "0141 000 0000",
      eventType: "wedding",
      eventDate: "2027-06-12",
      guestCount: 80,
      message: `TEST ONLY ${label}: a Saturday in June`,
    };
  }

  /** The enquiries this venue holds from one address. */
  async function storedFrom(email: string): Promise<{ id: string; state: string }[]> {
    const { rows } = await pool.query<{ id: string; state: string }>(
      "SELECT id, state FROM enquiries WHERE venue_id = $1 AND email = $2 ORDER BY created_at",
      [venue, email],
    );
    return rows;
  }

  /** The error lines naming an enquiry. */
  function errorsAbout(enquiryId: string): LogLine[] {
    return logged.map((line) => JSON.parse(line) as LogLine)
      .filter((line) => line.level >= 50 && line.enquiryId === enquiryId);
  }

  /** The guest's own words and details, none of which the route writes to the
   *  log of its own (the stand-in errors quote none of them either). */
  function expectNoGuestDetailsFromTheRoute(payload: Record<string, string | number>): void {
    const everything = logged.join("\n").toLowerCase();
    for (const field of ["email", "name", "phone", "message"]) {
      expect(everything, `a log line holds the guest's ${field}`).not.toContain(String(payload[field]).toLowerCase());
    }
  }

  /** Every report error monitoring was handed in this case: each error's text and its tags. */
  function reports(): { error: unknown; tags: Readonly<Record<string, string>> }[] {
    return sdk.captureException.mock.calls
      .map(([error, hint]) => ({ error: error instanceof Error ? error.message : error, tags: hint.tags }));
  }

  function enquire(payload: Record<string, string | number>): Promise<LightMyRequestResponse> {
    return server.inject({ method: "POST", url: "/public/enquiries", payload });
  }

  it("keeps the enquiry and answers 201 when the guest's acknowledgement cannot be rendered; the team is still emailed", async () => {
    failing.named.add("acknowledgement");
    const payload = asked("acknowledgement");
    const response = await enquire(payload);

    expect(response.statusCode, response.body).toBe(201);
    expect(response.json<{ data: { message: string } }>().data.message).toBe("Your enquiry has been sent to the events team");
    const kept = await storedFrom(String(payload.email));
    expect(kept.map((row) => row.state)).toEqual(["submitted"]);
    const enquiryId = kept[0]?.id ?? "";
    expect(response.json<{ data: { enquiryId: string } }>().data.enquiryId).toBe(enquiryId);

    // No acknowledgement was recorded; the team's email went as ever.
    await expectEmailsOf(enquiryId, { "enquiry-new:(id):fallback": "sent" });
    expect(errorsAbout(enquiryId).map((line) => ({ event: line.event, venueId: line.venueId, error: line.err?.message }))).toEqual([
      { event: "enquiry.acknowledgement_failed", venueId: venue, error: "TEST ONLY: the acknowledgement email could not be rendered" },
    ]);
    expect(reports(), "the failure is reported to error monitoring once, by its event and ids, and nothing else is").toEqual([{
      error: "TEST ONLY: the acknowledgement email could not be rendered",
      tags: { "enquiry.event": "enquiry.acknowledgement_failed", "enquiry.id": enquiryId, "enquiry.venue": venue },
    }]);
    expectNoGuestDetailsFromTheRoute(payload);
  }, 60_000);

  it("keeps the enquiry and answers 201 when even the report of its failed acknowledgement throws", async () => {
    failing.named.add("acknowledgement");
    sdk.captureException.mockImplementationOnce(() => { throw new TypeError("TEST ONLY: the monitoring call threw"); });
    const payload = asked("report-throws");
    const response = await enquire(payload);

    expect(response.statusCode, response.body).toBe(201);
    const kept = await storedFrom(String(payload.email));
    expect(kept.map((row) => row.state)).toEqual(["submitted"]);
    const enquiryId = kept[0]?.id ?? "";
    // Logged as ever; the report was attempted once and failed.
    expect(errorsAbout(enquiryId).map((line) => line.event)).toEqual(["enquiry.acknowledgement_failed"]);
    expect(sdk.captureException).toHaveBeenCalledTimes(1);
    await expectEmailsOf(enquiryId, { "enquiry-new:(id):fallback": "sent" });
  }, 60_000);

  it("keeps the enquiry and answers 201 when the team's email cannot be rendered; the guest is still acknowledged", async () => {
    failing.named.add("team");
    const payload = asked("team");
    const response = await enquire(payload);

    expect(response.statusCode, response.body).toBe(201);
    const kept = await storedFrom(String(payload.email));
    expect(kept.map((row) => row.state)).toEqual(["submitted"]);
    const enquiryId = kept[0]?.id ?? "";

    await expectEmailsOf(enquiryId, { "enquiry-acknowledged:(id)": "sent" });
    expect(errorsAbout(enquiryId).map((line) => ({ event: line.event, venueId: line.venueId, error: line.err?.message }))).toEqual([
      { event: "enquiry.team_email_failed", venueId: venue, error: "TEST ONLY: the team email could not be rendered" },
    ]);
    expect(reports(), "the failure is reported to error monitoring once, by its event and ids, and nothing else is").toEqual([{
      error: "TEST ONLY: the team email could not be rendered",
      tags: { "enquiry.event": "enquiry.team_email_failed", "enquiry.id": enquiryId, "enquiry.venue": venue },
    }]);
    expectNoGuestDetailsFromTheRoute(payload);
  }, 60_000);

  it.each([
    ["approved", "approved"],
    ["rejected", "rejected"],
  ] as const)("records the decision and answers 200 when the guest's %s email cannot be rendered", async (status, template) => {
    const enquiryId = randomUUID();
    const guest = `test-only-email-failure-decision-${status}-${run}@example.test`;
    await pool.query(
      `INSERT INTO enquiries (id, venue_id, space_id, state, name, email, guest_email, event_type, preferred_date)
       VALUES ($1, $2, $3, 'under_review', 'TEST ONLY Decision Guest', $4, $5, 'wedding', '2027-06-12')`,
      [enquiryId, venue, room, guest, guest],
    );
    failing.named.add(template);

    const response = await server.inject({
      method: "POST", url: `/enquiries/${enquiryId}/transition`,
      headers: { authorization: `Bearer ${JSON.stringify({ id: staff, email: `test-only-email-failure-staff-${run}@example.test`,
        role: "staff", platformRole: "none", venueId: venue })}` },
      payload: { status, from: "under_review", note: "TEST ONLY decision note" },
    });

    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<{ data: { state: string } }>().data).toMatchObject({ state: status, firstResponseAt: null });
    expect(response.json<{ email: unknown }>().email).toEqual({ state: "not_sent", sentAt: null, why: null, canSendAgain: true });
    const { rows: history } = await pool.query<{ from_status: string; to_status: string }>(
      "SELECT from_status, to_status FROM enquiry_status_history WHERE enquiry_id = $1", [enquiryId],
    );
    expect(history).toEqual([{ from_status: "under_review", to_status: status }]);

    // Kept as an email that did not go, so that the next person to look is told so.
    await expectEmailsOf(enquiryId, { [`enquiry-${status}:(id)`]: "failed" });
    expect(errorsAbout(enquiryId).map((line) => ({ event: line.event, error: line.err?.message }))).toEqual([
      { event: "enquiry.decision_email_failed", error: `TEST ONLY: the ${template} email could not be rendered` },
    ]);
    expect(reports(), "the failure is reported to error monitoring once, by its event and ids, and nothing else is").toEqual([{
      error: `TEST ONLY: the ${template} email could not be rendered`,
      tags: { "enquiry.event": "enquiry.decision_email_failed", "enquiry.id": enquiryId, "enquiry.venue": venue, "enquiry.status": status },
    }]);
    // The route writes neither the guest's address nor the staff note for them of its own.
    const everything = logged.join("\n").toLowerCase();
    expect(everything).not.toContain(guest);
    expect(everything).not.toContain("test only decision note");

    // Sent again once it can be written: the same decision's email, its client's first reply, and no second decision.
    failing.named.clear();
    const again = await server.inject({
      method: "POST", url: `/enquiries/${enquiryId}/decision-email`,
      headers: { authorization: `Bearer ${JSON.stringify({ id: staff, email: `test-only-email-failure-staff-${run}@example.test`,
        role: "staff", platformRole: "none", venueId: venue })}` },
    });
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json<{ data: unknown }>().data).toMatchObject({ enquiryId, decision: status, email: { state: "sent" } });
    await expectEmailsOf(enquiryId, { [`enquiry-${status}:(id)`]: "sent" });
    const { rows: [answered] } = await pool.query<{ state: string; channel: string | null; by: string | null; moves: number }>(
      `SELECT state, first_response_channel AS channel, first_response_by AS by,
         (SELECT count(*)::int FROM enquiry_status_history h WHERE h.enquiry_id = e.id) AS moves
       FROM enquiries e WHERE id = $1`, [enquiryId],
    );
    expect(answered).toEqual({ state: status, channel: "decision", by: staff, moves: 1 });
  }, 60_000);

  // The venue's name is read after the enquiry is stored, for the notice and
  // the emails. A read that fails there is reported and logged as the email
  // failures are, and the name falls back to the words used when a venue has
  // none: the enquiry is answered 201, once, and the emails still go.
  it("keeps the enquiry and answers 201 when its venue's name cannot be read after it is stored; reported and logged as the others", async () => {
    venueNameRead.fails = true;
    const payload = asked("venue-name");
    const response = await enquire(payload);

    expect(response.statusCode, response.body).toBe(201);
    const kept = await storedFrom(String(payload.email));
    expect(kept.map((row) => row.state)).toEqual(["submitted"]);
    const enquiryId = kept[0]?.id ?? "";
    expect(errorsAbout(enquiryId).map((line) => ({ event: line.event, venueId: line.venueId, error: line.err?.message }))).toEqual([
      { event: "enquiry.venue_name_failed", venueId: venue, error: "TEST ONLY: the venue's name could not be read" },
    ]);
    expect(reports(), "the failure is reported to error monitoring once, by its event and ids, and nothing else is").toEqual([{
      error: "TEST ONLY: the venue's name could not be read",
      tags: { "enquiry.event": "enquiry.venue_name_failed", "enquiry.id": enquiryId, "enquiry.venue": venue },
    }]);
    await expectEmailsOf(enquiryId, { "enquiry-acknowledged:(id)": "sent", "enquiry-new:(id):fallback": "sent" });
    expectNoGuestDetailsFromTheRoute(payload);
  }, 60_000);

  // An error that cannot be read (its message getter throws) makes the log's
  // error serializer throw. The report goes first and the log line is guarded,
  // so the answer is still the stored write's, and the failure still reported.

  /** Every report error monitoring was handed, with nothing read of the error but its kind. */
  function reportKinds(): { isError: boolean; tags: Readonly<Record<string, string>> }[] {
    return sdk.captureException.mock.calls.map(([error, hint]) => ({ isError: error instanceof Error, tags: hint.tags }));
  }

  it("keeps the enquiry and answers 201 with one report when its acknowledgement fails with an error that cannot be read", async () => {
    failing.unreadable.add("acknowledgement");
    const payload = asked("unreadable");
    const response = await enquire(payload);

    expect(response.statusCode, response.body).toBe(201);
    const kept = await storedFrom(String(payload.email));
    expect(kept.map((row) => row.state)).toEqual(["submitted"]);
    const enquiryId = kept[0]?.id ?? "";
    expect(reportKinds(), "the failure is reported to error monitoring once, by its event and ids, and nothing else is").toEqual([{
      isError: true, tags: { "enquiry.event": "enquiry.acknowledgement_failed", "enquiry.id": enquiryId, "enquiry.venue": venue },
    }]);
    await expectEmailsOf(enquiryId, { "enquiry-new:(id):fallback": "sent" });
  }, 60_000);

  it("keeps the enquiry and answers 201 with one report when its in-app notice fails with an error that cannot be read; both emails still go", async () => {
    failing.unreadable.add("notice");
    const payload = asked("notice-unreadable");
    const response = await enquire(payload);

    expect(response.statusCode, response.body).toBe(201);
    const kept = await storedFrom(String(payload.email));
    expect(kept.map((row) => row.state)).toEqual(["submitted"]);
    const enquiryId = kept[0]?.id ?? "";
    expect(reportKinds(), "the failure is reported to error monitoring once, by its event and ids, and nothing else is").toEqual([{
      isError: true, tags: { "enquiry.event": "enquiry.notification_failed", "enquiry.id": enquiryId, "enquiry.venue": venue },
    }]);
    await expectEmailsOf(enquiryId, { "enquiry-acknowledged:(id)": "sent", "enquiry-new:(id):fallback": "sent" });
  }, 60_000);

  it("records the decision and answers 200 with one report when its email fails with an error that cannot be read", async () => {
    const enquiryId = randomUUID();
    await pool.query(
      `INSERT INTO enquiries (id, venue_id, space_id, state, name, email, guest_email, event_type, preferred_date)
       VALUES ($1, $2, $3, 'under_review', 'TEST ONLY Decision Guest', $4, $5, 'wedding', '2027-06-12')`,
      [enquiryId, venue, room, `test-only-email-failure-decision-unreadable-${run}@example.test`,
        `test-only-email-failure-decision-unreadable-${run}@example.test`],
    );
    failing.unreadable.add("approved");

    const response = await server.inject({
      method: "POST", url: `/enquiries/${enquiryId}/transition`,
      headers: { authorization: `Bearer ${JSON.stringify({ id: staff, email: `test-only-email-failure-staff-${run}@example.test`,
        role: "staff", platformRole: "none", venueId: venue })}` },
      payload: { status: "approved", from: "under_review" },
    });

    expect(response.statusCode, response.body).toBe(200);
    const { rows: history } = await pool.query<{ to_status: string }>(
      "SELECT to_status FROM enquiry_status_history WHERE enquiry_id = $1", [enquiryId],
    );
    expect(history).toEqual([{ to_status: "approved" }]);
    expect(reportKinds(), "the failure is reported to error monitoring once, by its event and ids, and nothing else is").toEqual([{
      isError: true,
      tags: { "enquiry.event": "enquiry.decision_email_failed", "enquiry.id": enquiryId, "enquiry.venue": venue, "enquiry.status": "approved" },
    }]);
  }, 60_000);
});
