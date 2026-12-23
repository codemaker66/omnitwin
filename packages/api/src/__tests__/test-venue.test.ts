import Fastify, { type FastifyInstance, type FastifyPluginAsync } from "fastify";
import { getTableConfig, PgDialect } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import { venues } from "../db/schema.js";
import { clientRoutes } from "../routes/clients.js";
import { notificationRoutes } from "../routes/event-plan-lifecycle.js";
import { crmRoutes } from "../routes/crm.js";
import { enquiryRoutes } from "../routes/enquiries.js";
import { onboardingRoutes } from "../routes/onboarding.js";
import { opportunityRoutes } from "../routes/opportunities.js";
import { proposalRoutes } from "../routes/proposals.js";
import { quoteRoutes } from "../routes/quotes.js";
import { venueRoutes } from "../routes/venues.js";
import { runPageChecks } from "../services/competitor-watch-data.js";
import { depositAvailability } from "../services/deposits.js";
import type { DepositPayments } from "../services/payments/deposit-gateway.js";
import { drizzlePublicDiscoveryStore } from "../services/public-discovery.js";
import { TEST_MAIL_ADDRESS } from "../services/test-venue.js";
import { recordingDb, rowOf, type RecordingDb, type Row, type Statement } from "./helpers/recording-db.js";
import { migrationText, sqlWithoutComments } from "./migration-text.js";

// ---------------------------------------------------------------------------
// The marked test venue: who may mark one and when, which lists and figures
// leave it out, and that it takes no money. What it sends is in
// test-venue-messages.test.ts. Each case reads what a route really asks of the
// database; test-venue-postgres.test.ts runs the same rules on PostgreSQL, with
// a marked venue beside an ordinary one.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

const VENUE = "00000000-0000-4000-8000-000000009701";
const PROPOSAL = "00000000-0000-4000-8000-000000009702";
const CHECKS_MAIL = "checks@example.test";

function person(role: string, venueId: string | null, platformRole = "none"): { authorization: string } {
  return { authorization: `Bearer ${JSON.stringify({
    id: "00000000-0000-4000-8000-000000009703", email: "person@example.test", role, venueId, platformRole,
  })}` };
}
const platformAdmin = person("admin", null, "admin");
const venueAdmin = person("admin", VENUE);

async function serving(recording: RecordingDb, prefix: string, routes: FastifyPluginAsync<{ db: Database }>): Promise<FastifyInstance> {
  const server = Fastify();
  await server.register(routes, { db: recording.db, prefix });
  await server.ready();
  return server;
}

/** PostgreSQL's answer to an insert that returns the row it wrote. */
function insertedVenue(statement: Statement): readonly Row[] {
  return /^insert into "venues"/u.test(statement.text)
    ? [rowOf(venues, { id: VENUE, name: "Checks", slug: "checks", address: "1 Example Street", testMailTo: statement.params.find((value) => value === CHECKS_MAIL) ?? null })]
    : [];
}

const newVenue = { name: "Checks", slug: "checks", address: "1 Example Street" };

describe("marking a venue as a test venue", () => {
  it("is done by a platform admin, as the venue is made, with the address its email goes to", async () => {
    const recording = recordingDb(insertedVenue);
    const server = await serving(recording, "/venues", venueRoutes);
    const res = await server.inject({ method: "POST", url: "/venues", headers: platformAdmin, payload: { ...newVenue, testMailTo: CHECKS_MAIL } });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ data: { id: VENUE, testMailTo: CHECKS_MAIL } });
    expect(recording.matching(/^insert into "venues"/u)[0]?.params).toContain(CHECKS_MAIL);
    await server.close();
  });

  it("is refused to a venue's own administrator, who makes no venue at all", async () => {
    const recording = recordingDb(insertedVenue);
    const server = await serving(recording, "/venues", venueRoutes);
    const res = await server.inject({ method: "POST", url: "/venues", headers: venueAdmin, payload: { ...newVenue, testMailTo: CHECKS_MAIL } });
    expect(res.statusCode).toBe(403);
    expect(recording.statements).toEqual([]);
    await server.close();
  });

  it("never makes a real venue out of a mark it could not read", async () => {
    const recording = recordingDb(insertedVenue);
    const server = await serving(recording, "/venues", venueRoutes);
    for (const mark of [
      { testMailAddress: CHECKS_MAIL }, { test_mail_to: CHECKS_MAIL }, { testVenue: true },
      { testMailTo: "" }, { testMailTo: true }, { testMailTo: "not an address" },
      { testMailTo: "checks@example.test, guest@example.test" }, { testMailTo: "Checks <checks@example.test>" },
    ]) {
      const res = await server.inject({ method: "POST", url: "/venues", headers: platformAdmin, payload: { ...newVenue, ...mark } });
      expect(res.statusCode, JSON.stringify(mark)).toBe(400);
    }
    expect(recording.statements).toEqual([]);
    await server.close();
  });

  it("cannot be given, taken away or moved once the venue exists, by anybody", async () => {
    const recording = recordingDb((statement) => /^select/u.test(statement.text) ? [rowOf(venues, { id: VENUE, testMailTo: CHECKS_MAIL })] : []);
    const server = await serving(recording, "/venues", venueRoutes);
    for (const headers of [platformAdmin, venueAdmin]) {
      for (const testMailTo of [CHECKS_MAIL, "other@example.test", null, ""]) {
        const res = await server.inject({ method: "PATCH", url: `/venues/${VENUE}`, headers, payload: { name: "Renamed", testMailTo } });
        expect(res.statusCode, String(testMailTo)).toBe(400);
        expect(res.body).toContain("decided when it is made");
      }
    }
    expect(recording.matching(/^update/u)).toEqual([]);
    await server.close();
  });

  it("is not something the workspace set-up can do: it makes ordinary venues only", async () => {
    const recording = recordingDb();
    const server = await serving(recording, "/onboarding", onboardingRoutes);
    const res = await server.inject({ method: "POST", url: "/onboarding/managed-workspaces", headers: platformAdmin, payload: {
      organisationName: "Checks", venue: { ...newVenue, testMailTo: CHECKS_MAIL }, ownerInvite: { email: "owner@example.test" },
      entitlement: { planKey: "managed_deployment", billingProvider: "manual_invoice" },
    } });
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain("testMailTo");
    expect(recording.statements).toEqual([]);
    await server.close();
  });

  it("never shows its address in the answer a venue's own administrator reads", async () => {
    const recording = recordingDb((statement) => /^select/u.test(statement.text) ? [rowOf(venues, { id: VENUE, testMailTo: CHECKS_MAIL })] : []);
    const server = await serving(recording, "/venues", venueRoutes);
    const res = await server.inject({ method: "PATCH", url: `/venues/${VENUE}`, headers: venueAdmin, payload: { name: "Renamed" } });
    expect(res.statusCode, res.body).toBe(200);
    const [update] = recording.matching(/^update "venues"/u);
    expect(update?.text).toContain('returning "id"');
    expect(update?.text).not.toContain("test_mail_to");
    await server.close();
  });
});

describe("the public lists", () => {
  it("leave a test venue out of the rows and the count, whoever asks", async () => {
    for (const headers of [{}, venueAdmin, platformAdmin]) {
      const recording = recordingDb();
      const server = await serving(recording, "/venues", venueRoutes);
      expect((await server.inject({ method: "GET", url: "/venues", headers })).statusCode).toBe(200);
      expect(recording.statements).toHaveLength(2);
      for (const statement of recording.statements) expect(statement.text).toContain('"venues"."test_mail_to" is null');
      await server.close();
    }
  });

  it("still open a test venue by its own id, and never read its address", async () => {
    const recording = recordingDb((statement) => /from "venues"/u.test(statement.text) ? [[VENUE, "Checks", "checks", "1 Example Street", null, null, "Europe/London", null, null]] : []);
    const server = await serving(recording, "/venues", venueRoutes);
    const res = await server.inject({ method: "GET", url: `/venues/${VENUE}` });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ data: { id: VENUE, slug: "checks", spaces: [] } });
    for (const statement of recording.statements) expect(statement.text).not.toContain("test_mail_to");
    await server.close();
  });

  it("tell an assistant or a search engine nothing of one, even under a slug they may ask for", async () => {
    const recording = recordingDb();
    expect(await drizzlePublicDiscoveryStore(recording.db).loadVenue("trades-hall-glasgow")).toBeNull();
    expect(recording.statements.map((statement) => statement.text)).toEqual([expect.stringContaining('"venues"."test_mail_to" is null')]);
  });
});

describe("the unattended look at competitors' pages", () => {
  const run = { now: new Date("2026-12-22T09:00:00Z"), fetcher: { get: () => Promise.reject(new Error("no page is read here")) }, triggeredBy: null } as const;

  it("leaves out a test venue's made-up competitors", async () => {
    const recording = recordingDb();
    await runPageChecks(recording.db, { ...run, venueId: null, runBy: "schedule" });
    expect(recording.statements[0]?.text).toContain('"venues"."test_mail_to" is null');
  });

  it("still runs for the one venue a person asks it for", async () => {
    const recording = recordingDb();
    await runPageChecks(recording.db, { ...run, venueId: VENUE, runBy: "person" });
    expect(recording.statements).toHaveLength(1);
    expect(recording.statements[0]?.text).not.toContain("test_mail_to");
  });
});

describe("the figures and lists over every venue", () => {
  /** What leaves a test venue's rows out, by the table whose rows are read. */
  const leftOut = (table: string): string =>
    `NOT EXISTS (SELECT 1 FROM "venues" AS test_venue WHERE test_venue.id = "${table}"."venue_id" AND test_venue.test_mail_to IS NOT NULL)`;

  const lists: readonly (readonly [string, string, string, FastifyPluginAsync<{ db: Database }>])[] = [
    ["/crm", "/pipeline", "opportunities", crmRoutes],
    ["/opportunities", "", "opportunities", opportunityRoutes],
    ["/proposals", "", "proposals", proposalRoutes],
    ["/proposals", "/desk", "proposals", proposalRoutes],
    ["/quotes", "", "quotes", quoteRoutes],
    ["/enquiries", "", "enquiries", enquiryRoutes],
    ["/clients", "/recent", "enquiries", clientRoutes],
    ["/clients", "/upcoming", "enquiries", clientRoutes],
    ["/notifications", "", "event_plan_notifications", notificationRoutes],
    ["/notifications", "/unread-count", "event_plan_notifications", notificationRoutes],
  ];

  it.each(lists)("%s%s leaves a test venue's %s out of every count, total and row a platform admin reads", async (prefix, path, table, routes) => {
    const recording = recordingDb();
    const server = await serving(recording, prefix, routes);
    const res = await server.inject({ method: "GET", url: `${prefix}${path}`, headers: platformAdmin });
    expect(res.statusCode, res.body).toBe(200);
    expect(recording.statements.length).toBeGreaterThan(0);
    for (const statement of recording.statements) expect(statement.text).toContain(leftOut(table));
    await server.close();
  });

  it.each(lists)("%s%s reads a venue's own %s as before for its own team, a test venue's too", async (prefix, path, _table, routes) => {
    const recording = recordingDb();
    const server = await serving(recording, prefix, routes);
    const res = await server.inject({ method: "GET", url: `${prefix}${path}`, headers: venueAdmin });
    expect(res.statusCode, res.body).toBe(200);
    expect(recording.statements.length).toBeGreaterThan(0);
    for (const statement of recording.statements) {
      expect(statement.text).not.toContain("test_mail_to");
      expect(statement.params).toContain(VENUE);
    }
    await server.close();
  });

  it.each([
    ["/enquiries", `?venueId=${VENUE}`, enquiryRoutes],
    ["/quotes", `?proposalId=${PROPOSAL}`, quoteRoutes],
  ] as const)("%s%s answers a platform admin who names the venue or the proposal, a test one too", async (prefix, query, routes) => {
    const recording = recordingDb();
    const server = await serving(recording, prefix, routes);
    const res = await server.inject({ method: "GET", url: `${prefix}${query}`, headers: platformAdmin });
    expect(res.statusCode, res.body).toBe(200);
    expect(recording.statements.length).toBeGreaterThan(0);
    for (const statement of recording.statements) expect(statement.text).not.toContain("test_mail_to");
    await server.close();
  });
});

describe("money", () => {
  const never = (): Promise<never> => Promise.reject(new Error("the payment provider is never called here"));
  const ready = (mode: "test" | "live"): DepositPayments => ({
    status: "ready", venueSlug: "checks", frontendUrl: "https://planner.example.test",
    gateway: { mode, createCheckoutSession: never, closeCheckoutSession: never, paymentIntentMetadata: never, verifyWebhook: () => ({}) },
  });
  const venueNamed = (slug: string, testMailTo: string | null): Database => recordingDb(() => [[slug, testMailTo]]).db;

  it("is never taken at a test venue, with a test key or a live one, though the payment account is set to its slug", async () => {
    for (const mode of ["test", "live"] as const) {
      expect(await depositAvailability(venueNamed("checks", CHECKS_MAIL), ready(mode), VENUE)).toBe("off");
      expect(await depositAvailability(venueNamed("checks", null), ready(mode), VENUE)).toBe(mode);
    }
  });

  it("is still taken only at the venue the payment account is set to", async () => {
    expect(await depositAvailability(venueNamed("another", null), ready("test"), VENUE)).toBe("off");
    expect(await depositAvailability(recordingDb().db, ready("test"), VENUE)).toBe("off");
  });
});

describe("what the database holds", () => {
  it("is one plain address, by the same rule in the code, the schema and the migration", async () => {
    const quoted = `'${TEST_MAIL_ADDRESS.source.replaceAll("'", "''")}'`;
    const check = getTableConfig(venues).checks.find((entry) => entry.name === "venues_test_mail_to_check");
    if (check === undefined) throw new Error("the schema has no check on the test address");
    expect(new PgDialect().sqlToQuery(check.value).sql).toContain(quoted);
    const migration = sqlWithoutComments(await migrationText("_marked_test_venue"));
    expect(migration).toContain(`CHECK (test_mail_to IS NULL OR test_mail_to ~ ${quoted})`);

    for (const one of [CHECKS_MAIL, "o'neill+checks@mail.example.test", "a_b%c-d.e@example.test"]) expect(TEST_MAIL_ADDRESS.test(one), one).toBe(true);
    for (const other of ["", " ", "checks", "checks@example", "checks@example.test ", "checks@example.test\n", "a@example.test,b@example.test",
      "a@example.test;b@example.test", "a@example.test b@example.test", "Checks <checks@example.test>", "a@b@example.test", "@example.test"]) {
      expect(TEST_MAIL_ADDRESS.test(other), JSON.stringify(other)).toBe(false);
    }
  });

  it("refuses to change the mark on a venue that exists, for whatever writes to it", async () => {
    const migration = sqlWithoutComments(await migrationText("_marked_test_venue"));
    expect(migration).toMatch(/CREATE TRIGGER venues_test_mark_final\s+BEFORE UPDATE ON venues\s+FOR EACH ROW\s+WHEN \(OLD\.test_mail_to IS DISTINCT FROM NEW\.test_mail_to\)/u);
    expect(migration).toMatch(/RAISE EXCEPTION [^;]+USING ERRCODE = 'restrict_violation'/u);
  });
});
