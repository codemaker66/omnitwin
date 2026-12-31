import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { clientRoutes } from "../routes/clients.js";
import { crmRoutes } from "../routes/crm.js";
import { enquiryRoutes } from "../routes/enquiries.js";
import { notificationRoutes } from "../routes/event-plan-lifecycle.js";
import { opportunityRoutes } from "../routes/opportunities.js";
import { proposalRoutes } from "../routes/proposals.js";
import { quoteRoutes } from "../routes/quotes.js";
import { venueRoutes } from "../routes/venues.js";
import { runPageChecks } from "../services/competitor-watch-data.js";
import { EMAIL_RECORDS, testMailAddressFor } from "../services/email-venue.js";
import { insertBoundBookings } from "../services/event-binding.js";
import { drizzlePublicDiscoveryStore } from "../services/public-discovery.js";
import { sendPush } from "../services/push.js";

// ---------------------------------------------------------------------------
// A marked test venue beside an ordinary one, on migrated PostgreSQL: the
// column's check and the trigger refuse what they must, the public and the
// platform's lists show one venue and not the other, and what each sends goes
// where it should. test-venue.test.ts and test-venue-messages.test.ts hold the
// same rules without a database.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Test venue tests require the explicit disposable platform database");
  }
}

const provider = vi.fn<(message: { readonly to: string; readonly subject: string }) => unknown>();
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: (message: { readonly to: string; readonly subject: string }): unknown => provider(message) };
  },
}));
const { __resetResendClientForTests, sendEmail } = await import("../services/email.js");

const CHECKS_MAIL = "checks@example.test";
const OUTLINE = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 20 }, { x: 0, y: 20 }];
const platformAdmin = { authorization: `Bearer ${JSON.stringify({
  id: randomUUID(), email: "platform@example.test", role: "admin", venueId: null, platformRole: "admin",
})}` };

interface Seeded {
  readonly venueId: string;
  readonly slug: string;
  readonly staffId: string;
  readonly spaceId: string;
  readonly enquiryId: string;
  readonly opportunityId: string;
  readonly proposalId: string;
  readonly quoteId: string;
  readonly competitorId: string;
  readonly headers: { readonly authorization: string };
}

describe.skipIf(target === undefined)("a marked test venue beside an ordinary one, on PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  let marked: Seeded;
  let ordinary: Seeded;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `test_venue_${randomUUID()}` });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(venueRoutes, { db, prefix: "/venues" });
    await server.register(enquiryRoutes, { db, prefix: "/enquiries" });
    await server.register(clientRoutes, { db, prefix: "/clients" });
    await server.register(crmRoutes, { db, prefix: "/crm" });
    await server.register(opportunityRoutes, { db, prefix: "/opportunities" });
    await server.register(proposalRoutes, { db, prefix: "/proposals" });
    await server.register(quoteRoutes, { db, prefix: "/quotes" });
    await server.register(notificationRoutes, { db, prefix: "/notifications" });
    await server.ready();
    marked = await seeded(CHECKS_MAIL);
    ordinary = await seeded(null);
  }, 60_000);
  afterAll(async () => { await server?.close(); await pool?.end(); });

  beforeEach(() => {
    provider.mockReset();
    provider.mockResolvedValue({ data: { id: "message-1" }, error: null });
    process.env["RESEND_API_KEY"] = "re_test_key";
    __resetResendClientForTests();
  });

  /** A venue made as the API makes one, with one of each record a list or a figure reads. */
  async function seeded(testMailTo: string | null): Promise<Seeded> {
    const slug = `test-venue-${randomUUID().slice(0, 8)}`;
    const made = await server.inject({ method: "POST", url: "/venues", headers: platformAdmin,
      payload: { name: "TEST ONLY venue", slug, address: "Disposable fixture", ...(testMailTo === null ? {} : { testMailTo }) } });
    expect(made.statusCode, made.body).toBe(201);
    const venueId = made.json<{ data: { id: string } }>().data.id;
    const staffId = randomUUID(), spaceId = randomUUID(), enquiryId = randomUUID(), opportunityId = randomUUID();
    const proposalId = randomUUID(), quoteId = randomUUID(), competitorId = randomUUID();
    const staff = { id: staffId, email: `${staffId}@example.test`, role: "admin", venueId, platformRole: "none" };
    await db.insert(schema.users).values({ ...staff, name: "Fixture staff" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Grand Hall", slug: "grand-hall",
      widthM: "10.00", lengthM: "20.00", heightM: "7.00", floorPlanOutline: OUTLINE });
    const soon = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
    await db.insert(schema.enquiries).values({ id: enquiryId, venueId, spaceId, name: "Fixture guest", email: "guest@example.test",
      guestName: "Fixture guest", guestEmail: "guest@example.test", state: "submitted", preferredDate: soon });
    await db.insert(schema.opportunities).values({ id: opportunityId, venueId, title: "Fixture deal", stage: "new", estimatedValueMinor: 700_000 });
    await db.insert(schema.followUpTasks).values({ opportunityId, title: `Follow up ${venueId}`, dueAt: new Date("2020-01-01T09:00:00Z") });
    await db.insert(schema.proposals).values({ id: proposalId, venueId, title: "Fixture proposal", createdBy: staffId });
    await db.insert(schema.quotes).values({ id: quoteId, venueId, name: "Fixture quote", createdBy: staffId, subtotalMinor: 700_000, totalMinor: 700_000 });
    await db.insert(schema.competitorVenues).values({ id: competitorId, venueId, name: "Fixture rival", tier: "primary", reason: "Fixture",
      reviewDueOn: soon, website: "https://rival.example.test/", pricePageUrl: "https://rival.example.test/prices", checksAllowedAt: new Date() });
    return { venueId, slug, staffId, spaceId, enquiryId, opportunityId, proposalId, quoteId, competitorId,
      headers: { authorization: `Bearer ${JSON.stringify(staff)}` } };
  }

  async function read<T>(url: string, headers: { authorization?: string } = platformAdmin): Promise<T> {
    const res = await server.inject({ method: "GET", url, headers });
    expect(res.statusCode, res.body).toBe(200);
    return res.json<T>();
  }
  /** Every id on every page of a list, and the total its pages give. Other suites leave their rows in this database. */
  async function whole(url: string, headers: { authorization?: string } = platformAdmin): Promise<{ readonly ids: readonly string[]; readonly total: number }> {
    const ids: string[] = [];
    let total = Number.POSITIVE_INFINITY;
    for (let offset = 0; offset < total; offset += 100) {
      const page = await read<{ data: readonly { id: string }[]; meta: { total: number } }>(`${url}${url.includes("?") ? "&" : "?"}limit=100&offset=${String(offset)}`, headers);
      total = page.meta.total;
      ids.push(...page.data.map((row) => row.id));
    }
    return { ids, total };
  }

  it("stores no mark that is not one address, and never changes one", async () => {
    const insert = (testMailTo: string): Promise<unknown> => pool.query(
      "INSERT INTO venues (name, slug, address, test_mail_to) VALUES ('TEST ONLY refused', $1, 'Disposable fixture', $2)", [`refused-${randomUUID()}`, testMailTo]);
    for (const refused of ["", " ", "checks", "checks@example", "a@example.test, b@example.test", "Checks <checks@example.test>", "checks@example.test\n"]) {
      await expect(insert(refused), JSON.stringify(refused)).rejects.toMatchObject({ code: "23514", constraint: "venues_test_mail_to_check" });
    }
    const set = (venue: Seeded, value: string | null): Promise<unknown> => pool.query("UPDATE venues SET test_mail_to = $2 WHERE id = $1", [venue.venueId, value]);
    for (const [venue, value] of [[marked, null], [marked, "other@example.test"], [ordinary, CHECKS_MAIL]] as const) {
      await expect(set(venue, value)).rejects.toMatchObject({ code: "23001" });
    }
    const { rows } = await pool.query<{ test_mail_to: string | null }>("SELECT test_mail_to FROM venues WHERE id = ANY($1) ORDER BY test_mail_to NULLS LAST", [[marked.venueId, ordinary.venueId]]);
    expect(rows).toEqual([{ test_mail_to: CHECKS_MAIL }, { test_mail_to: null }]);
  });

  it("lets a test venue's own administrator change the rest of it, and never answers with the address", async () => {
    const renamed = await server.inject({ method: "PATCH", url: `/venues/${marked.venueId}`, headers: marked.headers, payload: { address: "Another fixture" } });
    expect(renamed.statusCode, renamed.body).toBe(200);
    expect(renamed.json()).toMatchObject({ data: { id: marked.venueId, address: "Another fixture" } });
    expect(renamed.body).not.toContain(CHECKS_MAIL);
    for (const testMailTo of [null, "other@example.test"]) {
      const refused = await server.inject({ method: "PATCH", url: `/venues/${marked.venueId}`, headers: platformAdmin, payload: { testMailTo } });
      expect(refused.statusCode).toBe(400);
    }
  });

  it("lists the ordinary venue to anyone and the test venue to nobody, in the rows and the count", async () => {
    const [{ count: live } = { count: -1 }] = (await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM venues WHERE deleted_at IS NULL AND test_mail_to IS NULL")).rows;
    for (const headers of [{}, platformAdmin]) {
      const listed = await whole("/venues", headers);
      expect(listed.total).toBe(live);
      expect(listed.ids).toContain(ordinary.venueId);
      expect(listed.ids).not.toContain(marked.venueId);
    }
    const opened = await server.inject({ method: "GET", url: `/venues/${marked.venueId}` });
    expect(opened.statusCode, opened.body).toBe(200);
    expect(opened.json()).toMatchObject({ data: { slug: marked.slug, spaces: [{ id: marked.spaceId }] } });
    expect(opened.body).not.toContain(CHECKS_MAIL);
  });

  it("tells an assistant or a search engine of the ordinary venue alone", async () => {
    const store = drizzlePublicDiscoveryStore(db);
    expect(await store.loadVenue(ordinary.slug)).toMatchObject({ id: ordinary.venueId });
    expect(await store.loadVenue(marked.slug)).toBeNull();
  });

  it("keeps the test venue's records out of every list a platform admin reads, and in its own team's", async () => {
    const lists: readonly (readonly [string, "enquiryId" | "opportunityId" | "proposalId" | "quoteId"])[] = [
      ["/enquiries?order=created_desc", "enquiryId"], ["/opportunities", "opportunityId"], ["/proposals", "proposalId"], ["/proposals/desk", "proposalId"], ["/quotes", "quoteId"],
    ];
    for (const [url, record] of lists) {
      const platform = await whole(url);
      expect(platform.ids, url).toContain(ordinary[record]);
      expect(platform.ids, url).not.toContain(marked[record]);
      expect(platform.ids, url).toHaveLength(platform.total);
      expect(await whole(url, marked.headers), url).toEqual({ ids: [marked[record]], total: 1 });
    }
    const short = async (url: string, headers?: { authorization: string }): Promise<readonly string[]> =>
      (await read<{ data: readonly { id: string }[] }>(url, headers)).data.map((row) => row.id);
    expect(await short("/clients/recent")).toContain(ordinary.enquiryId);
    for (const url of ["/clients/recent", "/clients/upcoming"]) {
      expect(await short(url), url).not.toContain(marked.enquiryId);
      expect(await short(url, marked.headers), url).toEqual([marked.enquiryId]);
    }
    expect(await whole(`/enquiries?venueId=${marked.venueId}`)).toEqual({ ids: [marked.enquiryId], total: 1 });
  });

  it("adds the ordinary venue's new deal to the platform's pipeline and the test venue's to nothing but its own", async () => {
    interface Pipeline { readonly data: { readonly pipelineValueMinor: number; readonly stageCounts: Readonly<Record<string, number>>; readonly due: { readonly overdue: number } } }
    const figures = async (headers?: { authorization: string }): Promise<readonly [number, number]> => {
      const { data } = await read<Pipeline>("/crm/pipeline", headers);
      return [data.pipelineValueMinor, data.stageCounts["new"] ?? 0];
    };
    const deal = (venue: Seeded): Promise<unknown> => db.insert(schema.opportunities).values({ venueId: venue.venueId, title: "Another fixture deal", stage: "new", estimatedValueMinor: 100_000 });
    const [value, count] = await figures();
    const [ownValue, ownCount] = await figures(marked.headers);
    await deal(marked);
    expect(await figures()).toEqual([value, count]);
    expect(await figures(marked.headers)).toEqual([ownValue + 100_000, ownCount + 1]);
    await deal(ordinary);
    expect(await figures()).toEqual([value + 100_000, count + 1]);
  });

  it("rings the platform admin's bell for the ordinary venue's notice and not for the test venue's, unless it is addressed to them", async () => {
    // An admin of the platform with a row of their own, as a notice to one person needs.
    const admin = { id: randomUUID(), email: `${randomUUID()}@example.test`, role: "admin", venueId: null, platformRole: "admin" };
    await db.insert(schema.users).values({ ...admin, name: "Fixture platform admin" });
    const headers = { authorization: `Bearer ${JSON.stringify(admin)}` };
    const unread = async (who: { authorization: string }): Promise<number> => (await read<{ data: { unread: number } }>("/notifications/unread-count", who)).data.unread;
    const listed = async (who: { authorization: string }): Promise<readonly string[]> =>
      (await read<{ data: readonly { id: string }[] }>("/notifications?limit=50", who)).data.map((row) => row.id);
    const notice = async (venueId: string | null, recipientUserId: string | null = null): Promise<string> => {
      const id = randomUUID();
      await db.insert(schema.eventPlanNotifications).values({ id, venueId, audienceRole: "admin", recipientUserId, title: "Fixture notice", body: "Fixture notice" });
      return id;
    };
    const [before, own] = [await unread(headers), await unread(marked.headers)];
    const atTheTestVenue = await notice(marked.venueId);
    expect(await unread(headers)).toBe(before);
    expect(await listed(headers)).not.toContain(atTheTestVenue);
    expect(await unread(marked.headers)).toBe(own + 1);
    expect(await listed(marked.headers)).toContain(atTheTestVenue);
    const rung = [await notice(ordinary.venueId), await notice(null), await notice(marked.venueId, admin.id)];
    expect(await unread(headers)).toBe(before + 3);
    expect(await listed(headers)).toEqual(expect.arrayContaining(rung));
  });

  it("looks unattended at the ordinary venue's competitors, and at the test venue's only when asked", async () => {
    const fetcher = { get: () => Promise.resolve({ kind: "response" as const, status: 200, body: "User-agent: *\nAllow: /", location: null }) };
    const swept = await runPageChecks(db, { venueId: null, now: new Date(), fetcher, runBy: "schedule", triggeredBy: null });
    const looked = swept.results.map((result) => result.competitorId);
    expect(looked).toContain(ordinary.competitorId);
    expect(looked).not.toContain(marked.competitorId);
    const asked = await runPageChecks(db, { venueId: marked.venueId, now: new Date(), fetcher, runBy: "person", triggeredBy: marked.staffId });
    expect(asked.results.map((result) => result.competitorId)).toEqual([marked.competitorId]);
  });

  it("finds the test venue from the record of every kind of email", async () => {
    const configurationId = randomUUID(), sheetId = randomUUID(), moveId = randomUUID(), invitationId = randomUUID(), requestId = randomUUID(), passId = randomUUID();
    const { venueId, spaceId } = marked;
    await db.insert(schema.configurations).values({ id: configurationId, venueId, spaceId, name: "Fixture layout", layoutStyle: "custom" });
    await db.insert(schema.configurationSheetSnapshots).values({ id: sheetId, configurationId, version: 1, payload: {}, sourceHash: "a".repeat(64) });
    await db.insert(schema.configurationReviewHistory).values({ id: moveId, configurationId, fromStatus: "submitted", toStatus: "rejected" });
    await db.insert(schema.userInvitations).values({ id: invitationId, email: `${invitationId}@example.test`, role: "staff", venueId });
    await db.insert(schema.requests).values({ id: requestId, venueId, roomId: spaceId, kind: "other", urgency: "soon", detail: "Fixture",
      requestedByName: "Fixture staff", requestedByRole: "admin", audienceRoles: ["admin"], idempotencyKey: `test-venue:${requestId}` });
    const [booking] = await insertBoundBookings(db, [{ venueId, spaceId, kind: "ink", title: "Fixture booking",
      startsAt: new Date("2030-05-04T10:00:00Z"), endsAt: new Date("2030-05-04T22:00:00Z") }]);
    const [letIn] = await db.insert(schema.eventParticipants).values({ eventId: booking?.eventId ?? "", venueId, email: "guest@example.test", part: "client" }).returning();
    const eventId = booking?.eventId ?? "", handoffPackId = randomUUID();
    await db.insert(schema.handoffPacks).values({ id: handoffPackId, eventId, configId: configurationId, snapshotId: sheetId, snapshotHash: "a".repeat(64), sourceLabel: "Fixture", summary: "Fixture" });
    await db.insert(schema.supplierCoordinationPacks).values({ id: passId, venueId, handoffPackId, eventId, title: "Fixture supplier", sourceSnapshotHash: "a".repeat(64), sourceDigest: "b".repeat(64), sourceLabel: "Fixture" });
    const records: Readonly<Record<string, string | undefined>> = {
      "enquiry-approved": marked.enquiryId, "enquiry-rejected": marked.enquiryId, "enquiry-acknowledged": marked.enquiryId, "enquiry-new": marked.enquiryId,
      "enquiry-reply": marked.enquiryId, "enquiry-booked": marked.enquiryId, "proposal-emailed": marked.proposalId,
      "deposit-asked": marked.proposalId, "proposal-answered": marked.proposalId,
      "venue-team-invitation": invitationId, "hold-reminder": booking?.id, "request-escalation": requestId, "event-invitation": letIn?.id,
      "config-submitted": sheetId, "config-approved": sheetId, "hallkeeper-notified": sheetId,
      "config-rejected": moveId, "config-changes-requested": moveId, "supplier-pass-emailed": passId,
    };
    for (const kind of EMAIL_RECORDS.keys()) {
      expect(await testMailAddressFor(db, `${kind}:${records[kind] ?? "missing"}:more`), kind).toBe(CHECKS_MAIL);
      expect(await testMailAddressFor(db, `${kind}:${randomUUID()}`), kind).toBeNull();
      expect(await testMailAddressFor(db, `${kind}:not-an-id`), kind).toBeNull();
    }
    expect(await testMailAddressFor(db, `enquiry-approved:${ordinary.enquiryId}`)).toBeNull();
  });

  it("sends the test venue's email to the controlled address alone, and the ordinary venue's to its guest", async () => {
    const letter = { to: "guest@example.test", subject: "Your enquiry", html: "<p>Hello</p>" };
    const keys = [marked, ordinary].map((venue) => `enquiry-approved:${venue.enquiryId}`);
    for (const idempotencyKey of keys) expect(await sendEmail(letter, { db, idempotencyKey })).toBe(true);
    expect(provider.mock.calls.map(([message]) => [message.to, message.subject])).toEqual([
      [CHECKS_MAIL, "[Test venue] Your enquiry"], ["guest@example.test", "Your enquiry"],
    ]);
    const rows = await db.select({ key: schema.emailSends.idempotencyKey, recipient: schema.emailSends.recipient, status: schema.emailSends.status })
      .from(schema.emailSends).where(inArray(schema.emailSends.idempotencyKey, keys));
    expect(new Map(rows.map((row) => [row.key, [row.recipient, row.status]]))).toEqual(new Map([
      [keys[0], [CHECKS_MAIL, "sent"]], [keys[1], ["guest@example.test", "sent"]],
    ]));
  });

  it("pushes nothing to a device at the test venue, and records that it did not", async () => {
    const send = vi.fn<() => Promise<{ statusCode: number }>>().mockResolvedValue({ statusCode: 201 });
    for (const [venue, status, calls] of [[marked, "not_sent", 0], [ordinary, "sent", 1]] as const) {
      send.mockClear();
      const [device] = await db.insert(schema.pushSubscriptions).values({ userId: venue.staffId, venueId: venue.venueId,
        endpoint: `https://push.example.test/${venue.staffId}`, p256dh: "key", auth: "auth", deviceKind: "phone" }).returning();
      if (device === undefined) throw new Error("Missing device fixture");
      const records = await sendPush(db, { venueId: venue.venueId, userIds: [venue.staffId], event: "request.landed", title: "Water", body: "Grand Hall",
        url: "/", tag: "request", idempotencyKeyBase: `push:test-venue:${venue.venueId}` }, { send });
      expect(records.map((record) => record.status)).toEqual([status]);
      expect(send).toHaveBeenCalledTimes(calls);
      const stored = await db.select({ status: schema.pushSends.status }).from(schema.pushSends).where(eq(schema.pushSends.subscriptionId, device.id));
      expect(stored).toEqual([{ status }]);
    }
  });
});
