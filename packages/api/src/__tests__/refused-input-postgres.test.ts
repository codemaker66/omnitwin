import { randomUUID } from "node:crypto";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import type { JwtUser } from "../middleware/auth.js";
import { VALUE_REFUSAL } from "../utils/sql-state.js";
import { disposablePlatformDatabase, serverOn } from "./helpers/plan-readers.js";

// ---------------------------------------------------------------------------
// What a person sends that cannot be kept is refused in words, never answered
// as a server error (500). Each case here was one: the API's fuzzer
// (src/scripts/fuzz-api.ts) found them, and each goes through the whole app
// and its production logger, on real constraints. A case also holds that the
// refusal wrote nothing and logged no error.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const target = disposablePlatformDatabase("Refused input tests");
const NOWHERE = randomUUID();

describe.skipIf(target === undefined)("input that cannot be kept, through the whole app", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  const lines: string[] = [];
  const venueId = randomUUID(), otherVenueId = randomUUID(), spaceId = randomUUID();
  const person = (role: string, at: string | null, platformRole: JwtUser["platformRole"] = "none"): JwtUser => {
    const id = randomUUID();
    return { id, email: `${id}@refused.invalid`, name: `Refused input ${role}`, role, platformRole, venueId: at };
  };
  const admin = person("admin", venueId), staff = person("staff", venueId);
  const stranger = person("staff", otherVenueId), platform = person("admin", null, "admin");

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `refused_input_${randomUUID().slice(0, 8)}`, max: 3 });
    db = drizzle(pool, { schema });
    await db.insert(schema.venues).values([venueId, otherVenueId].map((id) => (
      { id, name: "TEST ONLY refused input", slug: `refused-${id}`, address: "Disposable fixture" })));
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Room", slug: "room", widthM: "10", lengthM: "10", heightM: "3",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] });
    await db.insert(schema.users).values([admin, staff, stranger, platform].map((user) => ({
      id: user.id, email: user.email, name: user.name, role: user.role, venueId: user.venueId, platformRole: user.platformRole })));
    server = await serverOn(target, (line) => { lines.push(line); });
  }, 120_000);
  beforeEach(() => { lines.length = 0; });
  afterAll(async () => { await server?.close(); await pool?.end(); });

  function send(user: JwtUser, method: "POST" | "PATCH" | "GET", url: string, payload?: object): Promise<LightMyRequestResponse> {
    return server.inject({ method, url, headers: { authorization: `Bearer ${JSON.stringify(user)}` },
      ...(payload === undefined ? {} : { payload }) });
  }

  /** The errors the server logged for the last request: what would reach Sentry. */
  const errorsLogged = (): readonly string[] => lines.filter((line) => /"level":(?:50|60)/u.test(line));

  async function refused(answer: Promise<LightMyRequestResponse>, status: number, body: object): Promise<void> {
    const response = await answer;
    expect({ status: response.statusCode, body: response.json<object>() }).toMatchObject({ status, body });
    expect(errorsLogged()).toEqual([]);
  }

  const event = (over: object = {}): object => ({ venueId, name: "Refused input dinner", ...over });
  async function anEvent(): Promise<string> {
    const [row] = await db.insert(schema.events).values({ venueId, createdBy: admin.id, name: "Refused input dinner" }).returning();
    if (row === undefined) throw new Error("Missing fixture event");
    return row.id;
  }

  describe("a value PostgreSQL cannot keep at all", () => {
    it.each<[string, string, () => object]>([
      ["text with a null character", "/events", () => event({ name: "Dinner\u0000" })],
      ["the year 0000", "/events", () => event({ startsAt: "0000-01-01T00:00:00Z" })],
      ["a number beyond its column", "/events", () => event({ guestCount: 2_147_483_648 })],
      ["a null character inside a JSON column", "/integrations", () => ({ venueId, provider: "email", label: "Mail", config: { note: "a\u0000b" } })],
      ["half an emoji inside a JSON column", "/integrations", () => ({ venueId, provider: "email", label: "Mail", config: { note: "\ud83d" } })],
    ])("refuses %s, says so in the log without the value, and writes nothing", async (_what, url, payload) => {
      const before = await db.$count(schema.events) + await db.$count(schema.integrationConnections);
      await refused(send(admin, "POST", url, payload()), 400, { error: VALUE_REFUSAL, code: "VALIDATION_ERROR" });
      expect(lines.filter((line) => line.includes("db.value_refused"))).toHaveLength(1);
      expect(await db.$count(schema.events) + await db.$count(schema.integrationConnections)).toBe(before);
    });

    it("refuses a day whose end is past the calendar", async () => {
      await refused(send(staff, "GET", `/venues/${venueId}/rota/week?start=9999-12-31&view=floor`), 400, { code: "VALIDATION_ERROR" });
    });
  });

  describe("a signed-in enquiry", () => {
    const enquiry = (over: object): object => ({ configurationId: randomUUID(), venueId, spaceId, name: "Refused input", email: "refused@example.test", eventType: "Dinner", ...over });
    it.each([
      ["preferredDate", { preferredDate: "2027-02-30" }],
      ["preferredDate", { preferredDate: "0000-01-01" }],
      ["estimatedGuests", { estimatedGuests: 2_147_483_648 }],
    ])("names the field that cannot be: %s %j", async (field, over) => {
      await refused(send(admin, "POST", "/enquiries", enquiry(over)), 400,
        { code: "VALIDATION_ERROR", details: [expect.objectContaining({ path: [field] })] });
    });
  });

  describe("a new event", () => {
    it.each([["before", "2031-05-01T10:00:00.000Z"], ["the moment", "2031-05-01T18:00:00.000Z"]])("does not end %s it starts", async (_when, endsAt) => {
      await refused(send(admin, "POST", "/events", event({ startsAt: "2031-05-01T18:00:00.000Z", endsAt })), 400,
        { error: "Event end must be after its start", code: "VALIDATION_ERROR" });
    });

    it("takes a layout as a variant once: the second time it is told so, and there is still one", async () => {
      const eventId = await anEvent(), configurationId = randomUUID();
      await db.insert(schema.configurations).values({ id: configurationId, venueId, spaceId, userId: admin.id, name: "Refused input layout", layoutStyle: "dinner-rounds" });
      const variant = { configurationId, name: "Rounds" };
      expect((await send(admin, "POST", `/events/${eventId}/layout-variants`, variant)).statusCode).toBe(201);
      await refused(send(admin, "POST", `/events/${eventId}/layout-variants`, variant), 409, { code: "LAYOUT_ALREADY_A_VARIANT" });
      expect(await db.$count(schema.layoutVariants, eq(schema.layoutVariants.eventId, eventId))).toBe(1);
    });
  });

  it.each<[string, (venue: string) => object]>([
    ["/events", (venue) => ({ venueId: venue, name: "Nowhere" })],
    ["/integrations", (venue) => ({ venueId: venue, provider: "email", label: "Mail" })],
    ["/webhooks/outbound/test", (venue) => ({ venueId: venue, eventType: "event.created", payload: {} })],
    ["/people", (venue) => ({ venueId: venue, name: "Nobody" })],
    ["/people/organisations", (venue) => ({ venueId: venue, name: "Nobody & Co", kind: "organisation" })],
    ["/push/subscriptions", (venue) => ({ venueId: venue, endpoint: `https://push.example.test/${venue}`, keys: { p256dh: "k", auth: "a" }, deviceKind: "desk" })],
    ["/revenue-scenarios", (venue) => ({ venueId: venue, name: "Nowhere's rates", estimatedRevenueMinor: 100_00 })],
    ["/opportunities", (venue) => ({ venueId: venue, title: "Nowhere's dinner" })],
    ["/proposals", (venue) => ({ venueId: venue, title: "Nowhere's dinner" })],
  ])("tells a platform administrator that a venue is not there: %s", async (url, payload) => {
    await refused(send(platform, "POST", url, payload(NOWHERE)), 404, { error: "Venue not found", code: "NOT_FOUND" });
    // The same body for a venue that is there goes through, so it is the venue that was refused.
    expect((await send(platform, "POST", url, payload(venueId))).statusCode).toBeLessThan(300);
  });

  describe("an integration's credential", () => {
    const incoherent = { code: "VALIDATION_ERROR", error: expect.stringContaining("credential reference") as unknown };
    it("is kept with where it is kept, or not at all", async () => {
      const connection = { venueId, provider: "email", label: "Mail" };
      await refused(send(admin, "POST", "/integrations", { ...connection, credentialRef: "MAIL_KEY" }), 400, incoherent);
      await refused(send(admin, "POST", "/integrations", { ...connection, credentialMode: "env_ref" }), 400, incoherent);
      const made = await send(admin, "POST", "/integrations", { ...connection, credentialMode: "env_ref", credentialRef: "MAIL_KEY" });
      expect(made.statusCode).toBe(201);
      const { id } = made.json<{ data: { id: string } }>().data;
      await refused(send(admin, "PATCH", `/integrations/${id}`, { credentialRef: null }), 400, incoherent);
      expect((await send(admin, "PATCH", `/integrations/${id}`, { credentialMode: "not_configured", credentialRef: null })).statusCode).toBe(200);
    });
  });

  describe("a deal's task", () => {
    const newTask = { title: "Ring them back" };
    let tasks: string;
    beforeAll(async () => {
      const deal = await send(admin, "POST", "/opportunities", { venueId, title: "Refused input deal" });
      tasks = `/opportunities/${deal.json<{ data: { opportunity: { id: string } } }>().data.opportunity.id}/tasks`;
    });

    it.each([["a person who is not there", NOWHERE], ["a person of another venue", stranger.id]])("is not given to %s", async (_whom, assignedTo) => {
      await refused(send(admin, "POST", tasks, { ...newTask, assignedTo }), 400, { code: "ASSIGNEE_VENUE_MISMATCH" });
      expect(await db.$count(schema.followUpTasks, eq(schema.followUpTasks.assignedTo, assignedTo))).toBe(0);
    });

    it("is given to someone of the venue, or to whoever writes it down, a platform administrator too", async () => {
      for (const [who, assignedTo, to] of [[admin, staff.id, staff.id], [platform, platform.id, platform.id], [platform, null, platform.id]] as const) {
        const made = await send(who, "POST", tasks, { ...newTask, assignedTo });
        expect({ status: made.statusCode, to: made.json<{ data: { assignedTo: string } }>().data.assignedTo }).toEqual({ status: 201, to });
      }
    });
  });

  describe("an issue on the day", () => {
    async function anIssue(assignedTo: string | null = null): Promise<{ readonly url: string; readonly to: () => Promise<string | null | undefined> }> {
      const eventId = await anEvent(), id = randomUUID();
      await db.insert(schema.eventDayIssues).values({ id, eventId, title: "A chair is broken", detail: "By the door", assignedTo });
      return { url: `/events/${eventId}/issues/${id}`, to: async () => (await db.select({ to: schema.eventDayIssues.assignedTo })
        .from(schema.eventDayIssues).where(eq(schema.eventDayIssues.id, id)))[0]?.to };
    }

    it.each([["a person who is not there", NOWHERE], ["a person of another venue", stranger.id]])("is not given to %s", async (_whom, assignedTo) => {
      const issue = await anIssue();
      await refused(send(staff, "PATCH", issue.url, { assignedTo }), 400, { code: "ASSIGNEE_VENUE_MISMATCH" });
      expect(await issue.to()).toBeNull();
    });

    it("is given to someone of the venue, taken on by a platform administrator, and given back", async () => {
      const issue = await anIssue();
      for (const [who, assignedTo] of [[admin, staff.id], [platform, platform.id], [staff, null]] as const) {
        expect((await send(who, "PATCH", issue.url, { assignedTo })).statusCode).toBe(200);
        expect(await issue.to()).toBe(assignedTo);
      }
    });

    it("keeps the person it has through an edit that repeats them, though they have moved to another venue", async () => {
      const issue = await anIssue(stranger.id);
      expect((await send(staff, "PATCH", issue.url, { assignedTo: stranger.id, status: "in_progress" })).statusCode).toBe(200);
      expect(await issue.to()).toBe(stranger.id);
    });
  });

  it("refuses a comfort check that asks for a review and says none is needed", async () => {
    const scenario = (reviewRequired: boolean): object => ({ venueId, name: "Winter rates", estimatedRevenueMinor: 100_00,
      comfortConstraints: [{ constraintType: "circulation", label: "Room to move", status: "review_required", reviewRequired }] });
    await refused(send(admin, "POST", "/revenue-scenarios", scenario(false)), 400,
      { code: "VALIDATION_ERROR", details: [expect.objectContaining({ path: ["comfortConstraints", 0, "reviewRequired"] })] });
    expect((await send(admin, "POST", "/revenue-scenarios", scenario(true))).statusCode).toBe(201);
  });

  it("answers a command that the event's mission refuses once, and nothing goes on after the answer", async () => {
    const eventId = await anEvent();
    // Nothing has been compiled for this event, so there is nothing to start from.
    await refused(send(admin, "POST", `/events/${eventId}/mission`, { handoffPackId: randomUUID(), idempotencyKey: `refused-${randomUUID()}` }), 404,
      { error: "Mission resource not found", code: "NOT_FOUND" });
  });

  it("answers a run that the Event Architect refuses once, and nothing goes on after the answer", async () => {
    await refused(send(admin, "POST", "/event-architect/runs", { venueId, spaceId: randomUUID(), idempotencyKey: `refused-${randomUUID()}`, brief: {
      eventName: "Refused dinner", eventType: "dinner", guestCount: 30, layoutStyle: "dinner-rounds", budgetLimitMinor: null,
      preferredDate: null, startTime: null, endTime: null, serviceModel: "none", accessibilityRequirements: [], planningPrompt: null,
    } }), 404, { error: "Event Architect resource not found", code: "NOT_FOUND" });
  });
});
