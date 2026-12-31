import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { eq } from "drizzle-orm";
import { Pool } from "pg";
import { addRotaDays, rotaLocalDate } from "@omnitwin/types";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { authRoutes } from "../routes/auth.js";
import { clientRoutes } from "../routes/clients.js";
import { crmRoutes } from "../routes/crm.js";
import { prepareTimeMoveBody } from "../services/decisions.js";
import { enquirySummaryContext } from "../services/enquiry-summary-draft.js";
import { planNextWake } from "../services/escalation-scheduler.js";
import { runEscalationEmailPass, runRequestEscalationPass } from "../services/requests.js";

// ---------------------------------------------------------------------------
// What the server does by the clock is done by the venue's own clock, for a
// venue in New York as for one in Glasgow: the zone a sign-in hands its pages,
// the quiet hours of its emails, the day its lists call today, and the hours
// its prepared decisions name.
//
// Never loads .env and never falls back to DATABASE_URL: the platform gate's
// own disposable database on this machine, or the suite is skipped.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol) || parsed.hostname !== "127.0.0.1"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("The venue clock's suite needs the platform gate's own database on 127.0.0.1");
  }
}

const LONDON = "Europe/London";
const NEW_YORK = "America/New_York";

/** A zone where it is another day than in London at this moment: ahead of it from 10:00 UTC, behind it before. */
function whereItIsAnotherDay(now: number): string {
  const found = ["Pacific/Kiritimati", "Pacific/Pago_Pago"].find((zone) => rotaLocalDate(now, zone) !== rotaLocalDate(now, LONDON));
  if (found === undefined) throw new Error("no zone is on another day");
  return found;
}

describe.skipIf(target === undefined)("the venue's own clock, on migrated PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;

  beforeAll(async () => {
    pool = new Pool({ connectionString: target, application_name: `venue_clock_${randomUUID()}`, max: 6, options: "-c statement_timeout=20000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    await migrate(drizzle(pool), { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(authRoutes, { db, prefix: "/auth" });
    await server.register(clientRoutes, { db, prefix: "/clients" });
    await server.register(crmRoutes, { db, prefix: "/crm" });
    await server.ready();
  }, 180_000);

  afterAll(async () => { await server.close(); await pool.end(); });

  async function venueIn(timezone: string) {
    const venueId = randomUUID();
    const roomId = randomUUID();
    const adminId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: `A venue on ${timezone}`, slug: venueId, address: "Disposable fixture", timezone });
    await db.insert(schema.spaces).values({
      id: roomId, venueId, name: "Long Room", slug: "long-room", widthM: "10", lengthM: "10", heightM: "4",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }],
    });
    await db.insert(schema.users).values({ id: adminId, venueId, name: "The administrator", email: `${adminId}@clock.invalid`, role: "admin" });
    return { venueId, roomId, adminId, headers: bearer(adminId, venueId) };
  }

  function bearer(id: string, venueId: string | null, platformRole: "none" | "admin" = "none"): { authorization: string } {
    return { authorization: `Bearer ${JSON.stringify({ id, email: `${id}@clock.invalid`, role: "admin", platformRole, venueId })}` };
  }

  async function signedIn(headers: { authorization: string }): Promise<unknown> {
    const answer = await server.inject({ method: "GET", url: "/auth/me", headers });
    expect(answer.statusCode).toBe(200);
    return answer.json<{ data: { venueTimeZone?: unknown } }>().data.venueTimeZone;
  }

  it("hands a sign-in the clock of its venue, and nobody else's", async () => {
    const newYork = await venueIn(NEW_YORK);
    const glasgow = await venueIn(LONDON);
    expect(await signedIn(newYork.headers)).toBe(NEW_YORK);
    expect(await signedIn(glasgow.headers)).toBe(LONDON);
    expect(await signedIn(bearer(randomUUID(), null, "admin"))).toBeNull();
    // A zone nobody can read a clock by is London's, as everywhere else.
    const nowhere = await venueIn("Nowhere/At_All");
    expect(await signedIn(nowhere.headers)).toBe(LONDON);
  });

  it("says that it could not answer, rather than give London's clock, when the venue's cannot be read", async () => {
    const away = Fastify();
    const gone = drizzle(new Pool({ connectionString: "postgresql://postgres:postgres@127.0.0.1:1/none", connectionTimeoutMillis: 500 }), { schema });
    await away.register(authRoutes, { db: gone, prefix: "/auth" });
    const answer = await away.inject({ method: "GET", url: "/auth/me", headers: bearer(randomUUID(), randomUUID()) });
    expect(answer.statusCode).toBe(500);
    await away.close();
  });

  /** A request nobody has taken, due to escalate at `due`, at a venue whose quiet hours run from 22:00 to 07:00. */
  async function waitingAt(timezone: string, due: Date) {
    const venue = await venueIn(timezone);
    await db.insert(schema.venueSettings).values({ venueId: venue.venueId, requestEscalationSeconds: 180, quietHoursStart: "22:00", quietHoursEnd: "07:00" });
    const [request] = await db.insert(schema.requests).values({
      venueId: venue.venueId, roomId: venue.roomId, kind: "chairs", quantity: 10, urgency: "now", state: "sent",
      requestedByName: "Morag", requestedByRole: "client", requestedByUserId: venue.adminId, audienceRoles: ["staff"], idempotencyKey: randomUUID(), escalationDueAt: due,
    }).returning();
    if (request === undefined) throw new Error("expected the request");
    return { ...venue, requestId: request.id };
  }

  it("keeps a venue's escalation emails out of its own night, not London's", async () => {
    const resendKey = process.env["RESEND_API_KEY"];
    delete process.env["RESEND_API_KEY"];
    try {
      // 09:00 in London is 04:00 in New York.
      const early = new Date("2026-01-20T09:00:00.000Z");
      const due = new Date(early.getTime() - 1000);
      const newYork = await waitingAt(NEW_YORK, due);
      const glasgow = await waitingAt(LONDON, due);
      const pass = await runRequestEscalationPass(db, { now: early });
      expect(pass.failed).toEqual([]);
      const of = (id: string): unknown => pass.escalated.filter((item) => item.request.id === id).map((item) => [item.emailDeferred, item.emailedAdmins]);
      expect([of(newYork.requestId), of(glasgow.requestId)]).toEqual([[[true, 0]], [[false, 1]]]);

      // Its email is due at 07:00 in New York, 12:00 UTC, and goes then and no sooner.
      await db.update(schema.requests).set({ escalationEmailedAt: early }).where(eq(schema.requests.id, glasgow.requestId));
      expect(await planNextWake(db, early.getTime())).toBe(Date.parse("2026-01-20T12:00:00.000Z"));
      const emailed = async (at: string): Promise<boolean> => {
        await runEscalationEmailPass(db, { now: new Date(at) });
        const [row] = await db.select({ at: schema.requests.escalationEmailedAt }).from(schema.requests).where(eq(schema.requests.id, newYork.requestId));
        return row?.at !== null;
      };
      expect(await emailed("2026-01-20T11:59:00.000Z")).toBe(false);
      expect(await emailed("2026-01-20T12:00:00.000Z")).toBe(true);
    } finally {
      if (resendKey !== undefined) process.env["RESEND_API_KEY"] = resendKey;
    }
  });

  it("calls today what the venue's own wall calls today", async () => {
    const now = Date.now();
    const zone = whereItIsAnotherDay(now);
    const venue = await venueIn(zone);
    const today = rotaLocalDate(now, zone);
    const enquiry = async (preferredDate: string): Promise<void> => {
      await db.insert(schema.enquiries).values({
        venueId: venue.venueId, spaceId: venue.roomId, name: preferredDate, email: "guest@clock.invalid", state: "submitted", eventType: "wedding", preferredDate,
      });
    };
    for (const by of [-1, 0, 1]) await enquiry(addRotaDays(today, by));
    const upcoming = await server.inject({ method: "GET", url: "/clients/upcoming", headers: venue.headers });
    expect(upcoming.json<{ data: { name: string }[] }>().data.map((row) => row.name)).toEqual([today, addRotaDays(today, 1)]);

    // A next step due this moment is due today, by the clock on that wall and by no other;
    // so are the first and the last hour of its day, one of which is another day in London.
    const hours = Array.from({ length: 49 }, (_, hour) => now + (hour - 24) * 3_600_000).filter((at) => rotaLocalDate(at, zone) === today);
    const ends = [hours[0] ?? now, hours[hours.length - 1] ?? now];
    expect(ends.some((at) => rotaLocalDate(at, LONDON) !== rotaLocalDate(now, LONDON))).toBe(true);
    await db.insert(schema.opportunities).values([
      ...ends.map((at) => ({ venueId: venue.venueId, title: "Due within the day", stage: "new" as const, nextActionDueAt: new Date(at) })),
      { venueId: venue.venueId, title: "Due now", stage: "new", nextActionDueAt: new Date(now) },
      { venueId: venue.venueId, title: "Due a day ago", stage: "new", nextActionDueAt: new Date(now - 24 * 3_600_000) },
    ]);
    const pipeline = await server.inject({ method: "GET", url: "/crm/pipeline", headers: venue.headers });
    expect(pipeline.json<{ data: { due: unknown } }>().data.due).toEqual({ overdue: 1, today: 3 });
  });

  it("names the hours of a prepared move, and the day an enquiry came in, by the venue's clock", async () => {
    const venue = await venueIn(NEW_YORK);
    const eventId = randomUUID();
    await db.insert(schema.events).values({ id: eventId, venueId: venue.venueId, name: "Dinner", createdBy: venue.adminId });
    // 18:00 to 23:00 on 15 January in New York.
    const [booking] = await db.insert(schema.bookings).values({
      venueId: venue.venueId, spaceId: venue.roomId, eventId, kind: "ink", title: "Dinner", createdBy: venue.adminId,
      startsAt: new Date("2030-01-15T23:00:00.000Z"), endsAt: new Date("2030-01-16T04:00:00.000Z"),
    }).returning();
    if (booking === undefined) throw new Error("expected the booking");
    const body = await prepareTimeMoveBody(db, booking, { startsAt: "2030-01-16T00:00:00.000Z", endsAt: "2030-01-16T04:30:00.000Z" }, new Date("2030-01-01T12:00:00.000Z"));
    expect(body.intendedOutcome).toMatch(/Tue.*15 Jan 2030.*19:00.*Tue.*15 Jan 2030.*23:30/u);
    const labels = body.options.map((option) => option.label).join(" | ");
    expect(labels).toMatch(/Move it to Tue[^|]*15 Jan 2030[^|]*19:00[^|]*23:30/u);
    expect(labels).toMatch(/18:00[^|]*23:00/u);

    // 02:00 in London on the 16th is still the 15th in New York.
    const [enquiry] = await db.insert(schema.enquiries).values({
      venueId: venue.venueId, spaceId: venue.roomId, name: "A guest", email: "guest@clock.invalid", state: "submitted", eventType: "wedding",
      createdAt: new Date("2026-01-16T02:00:00.000Z"),
    }).returning();
    if (enquiry === undefined) throw new Error("expected the enquiry");
    expect((await enquirySummaryContext(db, enquiry)).context["receivedOn"]).toBe("2026-01-15");
  });
});
