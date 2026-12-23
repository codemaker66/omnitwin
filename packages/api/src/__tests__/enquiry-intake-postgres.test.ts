import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { EnquirySentenceReadingSchema } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { enquiryIntakeRoutes } from "../routes/enquiry-intake.js";

// ---------------------------------------------------------------------------
// T-941: a caller's sentence read into an enquiry's fields, through the route
// on a real database. Only the venue's own commercial team may ask, and a
// member of another venue is refused exactly as someone asking about a venue
// that does not exist; the venue's own rooms are matched and no other venue's;
// the date is read against the venue's today on its own clock; and the route
// writes nothing (its connections are read-only, so any write would fail).
//
// Opt-in, isolated PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const testUrl = process.env["VENVIEWER_ROUTE_TEST_DATABASE_URL"];
if (testUrl !== undefined) {
  const parsed = new URL(testUrl);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)
    || parsed.hostname !== "127.0.0.1" || parsed.port !== "55476"
    || parsed.pathname !== "/venviewer_route_atomicity_test"
    || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("Enquiry intake route tests require their explicit isolated loopback database");
  }
}

const VENUE = "b1111111-1111-4111-8111-111111111111";
const OTHER_VENUE = "b2222222-2222-4222-8222-222222222222";
const ODD_CLOCK_VENUE = "b3333333-3333-4333-8333-333333333333";
const CLOSED_VENUE = "b4444444-4444-4444-8444-444444444444";
const UNKNOWN_VENUE = "b5555555-5555-4555-8555-555555555555";
const GRAND_HALL = "c1111111-1111-4111-8111-111111111111";
const SALOON = "c2222222-2222-4222-8222-222222222222";
const OLD_ROOM = "c3333333-3333-4333-8333-333333333333";
const BALLROOM = "c4444444-4444-4444-8444-444444444444";

/** 23:30 GMT on Monday 21 December 2026: still the 21st in Glasgow, already the 22nd in Auckland. */
const CLOCK = new Date("2026-12-21T23:30:00Z");

const SENTENCE = "Call from Sarah Jones, 07700 900123, wedding on 14/3 for about 120 in the Grand Hall, or the Ballroom";
const REFUSED = { error: "Insufficient permissions", code: "FORBIDDEN" };

function as(role: string, venueId: string | null, platformRole: "none" | "admin" = "none"): { authorization: string } {
  return { authorization: `Bearer ${JSON.stringify({ id: randomUUID(), email: `${role}@example.test`, role, platformRole, venueId })}` };
}

describe.skipIf(testUrl === undefined)("a caller's sentence read for the venue's own team, on isolated PostgreSQL", () => {
  let fixture: Pool;
  let readOnly: Pool;
  let server: FastifyInstance;
  const fixtureSchema = `enquiry_intake_${randomUUID().replaceAll("-", "")}`;
  const looseTables: PgTable[] = [schema.venues, schema.spaces, schema.enquiries];

  async function ask(headers: { authorization: string } | Record<string, never>, venueId: string = VENUE, payload: unknown = { sentence: SENTENCE }) {
    const res = await server.inject({ method: "POST", url: `/venues/${venueId}/enquiry-intake/read`, headers, payload: payload as Record<string, unknown> });
    return { statusCode: res.statusCode, body: res.json<Record<string, unknown>>() };
  }

  async function counts(): Promise<Record<string, number>> {
    const result: Record<string, number> = {};
    for (const table of looseTables) {
      const name = getTableConfig(table).name;
      const { rows } = await fixture.query<{ n: string }>(`SELECT count(*) AS n FROM "${name}"`);
      result[name] = Number(rows[0]?.n);
    }
    return result;
  }

  beforeAll(async () => {
    fixture = new Pool({ connectionString: testUrl, application_name: fixtureSchema, max: 2, options: `-c search_path=${fixtureSchema}` });
    await fixture.query(`CREATE SCHEMA "${fixtureSchema}"`);
    for (const table of looseTables) {
      const config = getTableConfig(table);
      const columns = config.columns.map((column) => {
        let defaultSql = "";
        if (column.name === "id") defaultSql = " primary key default gen_random_uuid()";
        else if (column.name === "created_at" || column.name === "updated_at") defaultSql = " default now()";
        else if (column.name === "timezone") defaultSql = " default 'Europe/London'";
        else if (column.name === "sort_order") defaultSql = " default 0";
        return `"${column.name}" ${column.getSQLType()}${defaultSql}`;
      });
      await fixture.query(`CREATE TABLE "${config.name}" (${columns.join(", ")})`);
    }
    // The route's own connections cannot write: a write anywhere in the read would fail the request.
    readOnly = new Pool({
      connectionString: testUrl,
      application_name: `${fixtureSchema}_route`,
      max: 2,
      options: `-c search_path=${fixtureSchema} -c default_transaction_read_only=on`,
    });
    server = Fastify();
    await server.register(enquiryIntakeRoutes, { db: drizzle(readOnly, { schema }), now: () => CLOCK, prefix: "/venues" });
    await server.ready();
  }, 120_000);

  beforeEach(async () => {
    await fixture.query(`TRUNCATE ${looseTables.map((table) => `"${getTableConfig(table).name}"`).join(", ")}`);
    await fixture.query(
      `INSERT INTO venues (id, name, slug, address, timezone, deleted_at) VALUES
        ($1, 'Trades Hall Glasgow', 'trades-hall-glasgow', '85 Glassford Street', 'Europe/London', NULL),
        ($2, 'Harbour Rooms', 'harbour-rooms', '1 Quay Street', 'Pacific/Auckland', NULL),
        ($3, 'Odd Clock Hall', 'odd-clock-hall', '2 Elsewhere', 'Not/A_Zone', NULL),
        ($4, 'Closed Hall', 'closed-hall', '3 Elsewhere', 'Europe/London', now())`,
      [VENUE, OTHER_VENUE, ODD_CLOCK_VENUE, CLOSED_VENUE],
    );
    await fixture.query(
      `INSERT INTO spaces (id, venue_id, name, slug, sort_order, deleted_at) VALUES
        ($1, $2, 'Grand Hall', 'grand-hall', 0, NULL),
        ($3, $2, 'Saloon', 'saloon', 1, NULL),
        ($4, $2, 'Old Room', 'old-room', 2, now()),
        ($5, $6, 'Ballroom', 'ballroom', 0, NULL)`,
      [GRAND_HALL, VENUE, SALOON, OLD_ROOM, BALLROOM, OTHER_VENUE],
    );
  }, 60_000);

  afterAll(async () => {
    if (server !== undefined) await server.close();
    if (readOnly !== undefined) await readOnly.end();
    if (fixture !== undefined) {
      await fixture.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
      await fixture.end();
    }
  }, 60_000);

  it("reads the sentence for the venue's staff against its own rooms and its own today, writing nothing", async () => {
    const before = await counts();
    const answer = await ask(as("staff", VENUE));
    expect(answer.statusCode).toBe(200);
    const reading = EnquirySentenceReadingSchema.parse(answer.body["data"]);
    expect(reading).toMatchObject({
      today: "2026-12-21",
      timeZone: "Europe/London",
      name: { value: "Sarah Jones", confidence: "read" },
      phone: { value: "07700900123", confidence: "read" },
      occasion: { value: "wedding", confidence: "read" },
      date: { value: "2027-03-14", confidence: "read" },
      guests: { value: 120, confidence: "read" },
      // Another venue's Ballroom is not this venue's room.
      room: { value: { spaceId: GRAND_HALL, name: "Grand Hall" }, confidence: "read" },
      email: null,
      notUnderstood: ["Ballroom"],
    });
    expect(await counts()).toEqual(before);
  });

  it("matches the other venue's rooms for its own team, on its own clock", async () => {
    const answer = await ask(as("sales", OTHER_VENUE), OTHER_VENUE);
    expect(answer.statusCode).toBe(200);
    const reading = EnquirySentenceReadingSchema.parse(answer.body["data"]);
    expect(reading.today).toBe("2026-12-22");
    expect(reading.timeZone).toBe("Pacific/Auckland");
    expect(reading.room?.value).toEqual({ spaceId: BALLROOM, name: "Ballroom" });
    expect(reading.notUnderstood).toEqual(["Grand Hall"]);
  });

  it("does not match a room the venue has taken away", async () => {
    const answer = await ask(as("staff", VENUE), VENUE, { sentence: "Wedding in the Old Room for 80" });
    expect(answer.statusCode).toBe(200);
    const reading = EnquirySentenceReadingSchema.parse(answer.body["data"]);
    expect(reading.room).toBeNull();
    expect(reading.notUnderstood).toEqual(["Old Room"]);
  });

  it("reads on Glasgow's clock for a venue whose stored clock is not a time zone", async () => {
    const answer = await ask(as("manager", ODD_CLOCK_VENUE), ODD_CLOCK_VENUE, { sentence: "Wedding tomorrow" });
    expect(answer.statusCode).toBe(200);
    expect(answer.body["data"]).toMatchObject({ today: "2026-12-21", timeZone: "Europe/London", date: { value: "2026-12-22" } });
  });

  it.each([
    ["the venue's admin", as("admin", VENUE)],
    ["the venue's manager", as("manager", VENUE)],
    ["the venue's staff", as("staff", VENUE)],
    ["the venue's sales", as("sales", VENUE)],
    ["a platform admin who is the venue's admin", as("admin", VENUE, "admin")],
  ])("reads for %s", async (_, headers) => {
    expect((await ask(headers)).statusCode).toBe(200);
  });

  it.each([
    ["the venue's hallkeeper", as("hallkeeper", VENUE), VENUE],
    ["a client of the venue", as("client", VENUE), VENUE],
    ["a planner at the venue", as("planner", VENUE), VENUE],
    ["a caterer at the venue", as("caterer", VENUE), VENUE],
    ["an account with no venue", as("admin", null), VENUE],
    ["a platform admin with no venue", as("admin", null, "admin"), VENUE],
    ["a platform admin who works at another venue", as("admin", OTHER_VENUE, "admin"), VENUE],
    ["another venue's staff", as("staff", OTHER_VENUE), VENUE],
    ["another venue's sales", as("sales", OTHER_VENUE), VENUE],
    ["another venue's admin", as("admin", OTHER_VENUE), VENUE],
    ["a member asking about a venue that does not exist", as("staff", VENUE), UNKNOWN_VENUE],
    ["a member of a venue that has closed, asking about it", as("staff", CLOSED_VENUE), CLOSED_VENUE],
    ["a member asking about a closed venue that is not theirs", as("staff", VENUE), CLOSED_VENUE],
  ])("refuses %s with the same words, reading nothing", async (_, headers, venueId) => {
    const answer = await ask(headers, venueId);
    expect(answer).toEqual({ statusCode: 403, body: REFUSED });
  });

  it("refuses another venue's member with a bad sentence before reading the sentence", async () => {
    expect(await ask(as("staff", OTHER_VENUE), VENUE, { sentence: "" })).toEqual({ statusCode: 403, body: REFUSED });
  });

  it("asks for a sentence, refuses one too long to be a call's notes, and a malformed venue", async () => {
    expect(await ask(as("staff", VENUE), VENUE, { sentence: "   " })).toMatchObject({ statusCode: 400, body: { code: "VALIDATION_ERROR" } });
    expect(await ask(as("staff", VENUE), VENUE, {})).toMatchObject({ statusCode: 400, body: { code: "VALIDATION_ERROR" } });
    expect(await ask(as("staff", VENUE), VENUE, { sentence: "a".repeat(2001) })).toMatchObject({ statusCode: 400, body: { code: "VALIDATION_ERROR" } });
    expect(await ask(as("staff", VENUE), "not-a-venue")).toMatchObject({ statusCode: 400, body: { code: "VALIDATION_ERROR" } });
  });

  it("refuses anyone not signed in", async () => {
    expect((await ask({})).statusCode).toBe(401);
  });
});
