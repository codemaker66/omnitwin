import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance } from "fastify";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { configurationReviewRoutes } from "../routes/configuration-reviews.js";
import { resolveTiming } from "../services/hallkeeper-sheet-v2-data.js";

// ---------------------------------------------------------------------------
// The day in the email that tells a hallkeeper a layout is approved. It was
// the newest enquiry's preferred date, whatever day the room was booked for:
// a hallkeeper was told to set the hall on a day nobody comes. It is the day
// of the booking on the sheet that the email leads to, at the venue's own
// clock, and no day while no booking holds the room.
//
// The route runs on the migrated disposable platform database with the real
// templates; the send is a stand-in that records what it was handed. Never
// reads DATABASE_URL or an env file.
// ---------------------------------------------------------------------------

interface Sent { readonly to: string; readonly html: string }
const email = vi.hoisted(() => vi.fn<(message: Sent, options: { readonly idempotencyKey?: string }) => void>());
vi.mock("../services/email.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/email.js")>(),
  sendEmailAsync: email,
}));

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("The approval email's day requires the explicit disposable platform database");
  }
}

interface Booked { readonly startsAt: string; readonly endsAt: string; readonly status?: "active" | "cancelled"; readonly event?: "confirmed" | "cancelled" }

describe.skipIf(target === undefined)("the day in the approval's email to the hallkeepers, on migrated PostgreSQL", () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, max: 4, options: "-c statement_timeout=15000 -c lock_timeout=12000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify({ logger: false });
    await server.register(configurationReviewRoutes, { db, prefix: "/configurations" });
    await server.ready();
  }, 60_000);
  beforeEach(() => { email.mockReset(); });
  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  /** A layout for an enquiry that hoped for 5 March 2032, with these bookings of its room, sent and approved. What the hallkeeper reads, and the start on the sheet. */
  async function approved(bookings: readonly Booked[]): Promise<{ readonly text: string; readonly sheet: string | null }> {
    const [venueId, spaceId, configId, chairId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    const people = { planner: randomUUID(), staff: randomUUID(), hallkeeper: randomUUID() };
    const address = (id: string): string => `${id}@approval-day.invalid`;
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY approval day", slug: venueId, address: "Disposable fixture", timezone: "Europe/London" });
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "Room", slug: "room", widthM: "20", lengthM: "20", heightM: "4",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }] });
    await db.insert(schema.users).values([
      { id: people.planner, name: "Planner", email: address(people.planner), role: "planner" },
      { id: people.staff, venueId, name: "Staff", email: address(people.staff), role: "staff" },
      { id: people.hallkeeper, venueId, name: "Hallkeeper", email: address(people.hallkeeper), role: "hallkeeper" },
    ]);
    await db.insert(schema.assetDefinitions).values({ id: chairId, name: "TEST ONLY chair", category: "chair", widthM: "0.5", depthM: "0.5", heightM: "0.9" });
    await db.insert(schema.configurations).values({ id: configId, venueId, spaceId, userId: people.planner, name: "TEST ONLY dinner", slug: "approval-day", layoutStyle: "custom" });
    await db.insert(schema.placedObjects).values({ id: randomUUID(), configurationId: configId, assetDefinitionId: chairId,
      positionX: "2", positionY: "0", positionZ: "2", coordinateWriteToken: randomUUID() });
    await db.insert(schema.enquiries).values({ venueId, spaceId, configurationId: configId, state: "under_review", name: "TEST ONLY guest",
      email: address("guest"), preferredDate: "2032-03-05" });
    for (const { startsAt, endsAt, status = "active", event = "confirmed" } of bookings) {
      const eventId = randomUUID();
      await db.insert(schema.events).values({ id: eventId, venueId, name: "TEST ONLY dinner", status: event, createdBy: people.staff });
      await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: configId, linkType: "variant_configuration" });
      await db.insert(schema.bookings).values({ venueId, spaceId, eventId, kind: "ink", status, title: "TEST ONLY dinner",
        startsAt: new Date(startsAt), endsAt: new Date(endsAt) });
    }
    const review = async (who: "planner" | "staff", action: string): Promise<void> => {
      const response = await server.inject({ method: "POST", url: `/configurations/${configId}/review/${action}`, payload: {},
        headers: { authorization: `Bearer ${JSON.stringify({ id: people[who], email: address(people[who]), role: who, platformRole: "none", venueId: who === "planner" ? null : venueId })}` } });
      expect(response.statusCode, response.body).toBe(200);
    };
    await review("planner", "submit");
    await review("staff", "start-review");
    await review("staff", "approve");
    const mine = (): readonly Sent[] => email.mock.calls.map(([message]) => message).filter((message) => message.to === address(people.hallkeeper));
    await expect.poll(() => mine().length, { timeout: 5000 }).toBe(1);
    return {
      text: (mine()[0]?.html ?? "").replaceAll(/<style[\s\S]*?<\/style>|<[^>]+>/gu, " ").replaceAll(/\s+/gu, " "),
      sheet: (await resolveTiming(db, { id: configId, spaceId, venueId }))?.eventStart ?? null,
    };
  }

  it("is the day the room is booked for, and not the day the enquiry hoped for", async () => {
    const { text, sheet } = await approved([{ startsAt: "2032-03-12T18:00:00.000Z", endsAt: "2032-03-12T23:00:00.000Z" }]);
    expect(sheet).toBe("2032-03-12T18:00:00.000Z");
    expect(text).toContain("Friday, 12 March 2032");
    expect(text).not.toContain("5 March");
  });

  it("is the day at the venue: half past midnight in Glasgow is not the evening before", async () => {
    const { text } = await approved([{ startsAt: "2032-06-11T23:30:00.000Z", endsAt: "2032-06-12T04:00:00.000Z" }]);
    expect(text).toContain("Saturday, 12 June 2032");
  });

  it("is of the event that goes ahead: neither a booking nor an event that was cancelled gives it", async () => {
    const { text } = await approved([
      { startsAt: "2032-02-06T18:00:00.000Z", endsAt: "2032-02-06T23:00:00.000Z", status: "cancelled" },
      { startsAt: "2032-02-13T18:00:00.000Z", endsAt: "2032-02-13T23:00:00.000Z", event: "cancelled" },
      { startsAt: "2032-03-12T18:00:00.000Z", endsAt: "2032-03-12T23:00:00.000Z" },
    ]);
    expect(text).toContain("Friday, 12 March 2032");
    expect(text).not.toContain("February");
  });

  it("is no day at all while nothing holds the room, as on the sheet", async () => {
    const { text, sheet } = await approved([]);
    expect(sheet).toBeNull();
    expect(text).toContain("TEST ONLY dinner");
    expect(text).not.toMatch(/\bMarch\b|\b2032\b/u);
  });
});
