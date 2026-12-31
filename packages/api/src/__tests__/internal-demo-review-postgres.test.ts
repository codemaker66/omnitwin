import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { asc, eq } from "drizzle-orm";
import type { BookingKind, BookingLiveness } from "@omnitwin/types";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "../db/schema.js";
import { configurationReviewRoutes } from "../routes/configuration-reviews.js";
import { configurationRoutes } from "../routes/configurations.js";
import { hallkeeperSheetRoutes } from "../routes/hallkeeper-sheet.js";
import { InternalDemoNameSchema } from "../services/internal-demo-review.js";
import { assembleSheetDataV2 } from "../services/hallkeeper-sheet-v2-data.js";

const email = vi.hoisted(() => vi.fn());
vi.mock("../services/email.js", () => ({ sendEmailAsync: email }));

const target = process.env["VENVIEWER_INTERNAL_DEMO_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55476"
    || parsed.pathname !== "/venviewer_internal_demo_review_test" || parsed.search || parsed.hash) {
    throw new Error("Internal review tests require their explicit disposable loopback database");
  }
}

describe("explicit persisted demo name contract", () => {
  it.each(["DEMO ONLY - rehearsal", "DEMO ONLY — rehearsal"])("accepts %s", name => {
    expect(InternalDemoNameSchema.safeParse(name).success).toBe(true);
  });
  it.each(["Actual event DEMO ONLY - rehearsal", "demo only - rehearsal", " DEMO ONLY - rehearsal",
    "DEMO ONLY plan", "DEMO ONLY - ", "DEMO ONLY — \nrehearsal", "DEMO ONLY - x\n"])("rejects %s", name => {
    expect(InternalDemoNameSchema.safeParse(name).success).toBe(false);
  });
});

describe.skipIf(target === undefined)("supported internal review routes on disposable PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target });
    expect((await pool.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database)
      .toBe("venviewer_internal_demo_review_test");
    db = drizzle(pool, { schema });
    await migrate(db, { migrationsFolder: resolve(import.meta.dirname, "../../drizzle") });
    server = Fastify();
    await server.register(configurationRoutes, { db, prefix: "/configurations" });
    await server.register(configurationReviewRoutes, { db, prefix: "/configurations" });
    await server.register(hallkeeperSheetRoutes, { db, prefix: "/hallkeeper" });
    await server.ready();
  }, 120000);
  beforeEach(() => { email.mockClear(); });
  afterAll(async () => { await server?.close(); await pool?.end(); });

  async function fixture(options: { role?: string; name?: string; eventName?: string; public?: boolean; linked?: boolean; visibility?: string } = {}) {
    const venueId = randomUUID(), roomId = randomUUID(), userId = randomUUID(), configId = randomUUID(), eventId = randomUUID();
    const assetId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "Disposable venue", slug: venueId, address: "Test only" });
    await db.insert(schema.spaces).values({ id: roomId, venueId, name: "Room", slug: "room", widthM: "10", lengthM: "10", heightM: "3",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] });
    await db.insert(schema.users).values([
      { id: userId, venueId, name: "Test actor", email: `${userId}@demo.invalid`, role: options.role ?? "admin" },
      { venueId, name: "Test staff", email: `${randomUUID()}@demo.invalid`, role: "staff" },
      { venueId, name: "Test hallkeeper", email: `${randomUUID()}@demo.invalid`, role: "hallkeeper" },
    ]);
    await db.insert(schema.configurations).values({ id: configId, venueId, spaceId: roomId,
      userId: options.public === true ? null : userId, name: options.name ?? "DEMO ONLY - Internal rehearsal",
      slug: "plan", layoutStyle: "custom", isPublicPreview: options.public ?? false, visibility: options.visibility ?? "private" });
    await db.insert(schema.assetDefinitions).values({ id: assetId, name: "Chair", category: "chair", widthM: ".45", depthM: ".45", heightM: ".9", collisionType: "box" });
    await db.insert(schema.placedObjects).values({ configurationId: configId, assetDefinitionId: assetId, positionX: "1", positionY: "0", positionZ: "1", coordinateWriteToken: randomUUID() });
    await db.insert(schema.events).values({ id: eventId, venueId, createdBy: userId, name: options.eventName ?? "DEMO ONLY — Event rehearsal" });
    if (options.linked !== false) await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId: configId, linkType: "variant_configuration" });
    const headers = { authorization: `Bearer ${JSON.stringify({ id: userId, name: "Test actor", email: `${userId}@demo.invalid`, role: options.role ?? "admin", venueId })}` };
    return { configId, venueId, roomId, userId, eventId, headers };
  }
  type Fixture = Awaited<ReturnType<typeof fixture>>;
  function post(f: Fixture, action: string, payload: Record<string, unknown> = {}) {
    return server.inject({ method: "POST", url: `/configurations/${f.configId}/review/${action}`, headers: f.headers, payload });
  }
  async function state(f: Fixture) {
    const [config] = await db.select().from(schema.configurations).where(eq(schema.configurations.id, f.configId));
    const snapshots = await db.select().from(schema.configurationSheetSnapshots).where(eq(schema.configurationSheetSnapshots.configurationId, f.configId));
    // In the order written: without an order, PostgreSQL may return rows in any.
    const history = await db.select().from(schema.configurationReviewHistory).where(eq(schema.configurationReviewHistory.configurationId, f.configId))
      .orderBy(asc(schema.configurationReviewHistory.createdAt));
    const audit = await db.select().from(schema.generalAuditLog).where(eq(schema.generalAuditLog.targetId, f.configId))
      .orderBy(asc(schema.generalAuditLog.createdAt));
    return { config, snapshots, history, audit };
  }

  it("defaults to requesting emails on submit and approval", async () => {
    const f = await fixture({ name: "Real event plan", eventName: "Real event" });
    expect((await post(f, "submit")).statusCode).toBe(200);
    await expect.poll(() => email.mock.calls.length).toBe(1);
    expect((await post(f, "start-review")).statusCode).toBe(200);
    const approved = await post(f, "approve");
    expect(approved.statusCode).toBe(200);
    expect(approved.json< { data: { notificationPolicy: string } } >().data.notificationPolicy).toBe("team_requested");
    await expect.poll(() => email.mock.calls.length).toBe(3);
  });

  // The day in the email that tells the hallkeepers a layout was approved. A client asks for a day; the Diary books one. The
  // email gives the day the room is booked for, as the reviews desk and the setup sheet do, and says so when there is none.
  describe("the day the hallkeepers are emailed", () => {
    const asksFor = (f: Fixture, preferredDate: string) => db.insert(schema.enquiries).values({
      venueId: f.venueId, spaceId: f.roomId, configurationId: f.configId, state: "submitted", name: "Test guest", email: `${randomUUID()}@demo.invalid`, preferredDate });
    const books = (f: Fixture, startsAt: string, endsAt: string, more: { kind?: BookingKind; status?: BookingLiveness } = {}) => db.insert(schema.bookings).values({
      venueId: f.venueId, spaceId: f.roomId, eventId: f.eventId, title: "Test booking", kind: more.kind ?? "ink", status: more.status ?? "active",
      startsAt: new Date(startsAt), endsAt: new Date(endsAt) });

    /** Submits and approves it. What the hallkeeper's email gives as its date, and the day the desk's queue and the setup sheet go by. */
    async function approvedAndTold(f: Fixture): Promise<{ readonly emailed: string | null; readonly html: string; readonly desk: string | null; readonly sheet: string | null }> {
      expect((await post(f, "submit")).statusCode).toBe(200);
      expect((await post(f, "start-review")).statusCode).toBe(200);
      const queue = await server.inject({ method: "GET", url: "/configurations/reviews/pending", headers: f.headers });
      const row = queue.json<{ data: { entries: { id: string; eventStartsAt: string | null }[] } }>().data.entries.find((entry) => entry.id === f.configId);
      expect(row, queue.body).toBeDefined();
      expect((await post(f, "approve")).statusCode).toBe(200);
      const told = () => (email.mock.calls as [{ html: string }, { idempotencyKey: string }][])
        .find(([, { idempotencyKey }]) => idempotencyKey.startsWith("hallkeeper-notified:"))?.[0].html;
      await expect.poll(told, { timeout: 10_000 }).toBeDefined();
      const html = told() ?? "";
      const sheet = await assembleSheetDataV2(db, f.configId, "http://127.0.0.1");
      return { emailed: />Date<\/td><td[^>]*>([^<]*)</u.exec(html)?.[1] ?? null, html,
        desk: row?.eventStartsAt ?? null, sheet: sheet?.payload.timing?.eventStart ?? null };
    }

    it("is the booked one, not the one the client first asked for", async () => {
      const f = await fixture({ name: "Real event plan", eventName: "Real event" });
      await asksFor(f, "2030-05-14");
      await books(f, "2030-05-21T17:00:00.000Z", "2030-05-21T21:00:00.000Z");
      const { emailed, html, desk, sheet } = await approvedAndTold(f);
      expect(emailed).toBe("Tuesday 21 May 2030");
      expect(html).not.toContain("14 May");
      expect([desk, sheet]).toEqual(["2030-05-21T17:00:00.000Z", "2030-05-21T17:00:00.000Z"]);
    });

    it("is the booked one when nobody asked for a day: the layout was started from the event", async () => {
      const f = await fixture({ name: "Real event plan", eventName: "Real event" });
      // Half past midnight in Glasgow, still the 20th in UTC: the day is the venue's.
      await books(f, "2030-05-20T23:30:00.000Z", "2030-05-21T21:00:00.000Z");
      const { emailed, desk, sheet } = await approvedAndTold(f);
      expect(emailed).toBe("Tuesday 21 May 2030");
      expect([desk, sheet]).toEqual(["2030-05-20T23:30:00.000Z", "2030-05-20T23:30:00.000Z"]);
    });

    it("is the next one not over yet when the event holds the room more than once", async () => {
      const f = await fixture({ name: "Real event plan", eventName: "Real event" });
      await books(f, "2020-05-19T17:00:00.000Z", "2020-05-19T21:00:00.000Z");
      await books(f, "2030-05-23T17:00:00.000Z", "2030-05-23T21:00:00.000Z");
      await books(f, "2030-05-21T17:00:00.000Z", "2030-05-21T21:00:00.000Z");
      const { emailed, desk, sheet } = await approvedAndTold(f);
      expect(emailed).toBe("Tuesday 21 May 2030");
      expect([desk, sheet]).toEqual(["2030-05-21T17:00:00.000Z", "2030-05-21T17:00:00.000Z"]);
    });

    it("is the day guests come in when the hire starts the evening before, as on the sheet", async () => {
      const f = await fixture({ name: "Real event plan", eventName: "Real event" });
      await books(f, "2030-05-20T19:00:00.000Z", "2030-05-21T21:00:00.000Z");
      await db.insert(schema.eventPhases).values({ eventId: f.eventId, spaceId: f.roomId, templateKey: "arrival", name: "Arrival", sortOrder: 0,
        durationMinutes: 30, startsAt: new Date("2030-05-21T17:00:00.000Z") });
      const { emailed, sheet } = await approvedAndTold(f);
      expect(emailed).toBe("Tuesday 21 May 2030");
      expect(sheet).toBe("2030-05-21T17:00:00.000Z");
    });

    it.each(["asked for and never booked", "asked for, its booking released", "asked for, only of interest so far", "neither asked for nor booked"])("is not in the Diary when it was %s", async (standing) => {
      const f = await fixture({ name: "Real event plan", eventName: "Real event" });
      if (standing.startsWith("asked for")) await asksFor(f, "2030-05-14");
      if (standing.endsWith("released")) await books(f, "2030-05-21T17:00:00.000Z", "2030-05-21T21:00:00.000Z", { status: "released" });
      if (standing.includes("interest")) await books(f, "2030-05-21T17:00:00.000Z", "2030-05-21T21:00:00.000Z", { kind: "prospect" });
      const { emailed, html, desk, sheet } = await approvedAndTold(f);
      expect(emailed).toBe("Not in the Diary");
      expect(html).not.toContain("May 2030");
      expect([desk, sheet]).toEqual([null, null]);
    });

    it("is not in the Diary when the event was called off and its booking still stands, as on the sheet", async () => {
      const f = await fixture({ name: "Real event plan", eventName: "Real event" });
      await books(f, "2030-05-21T17:00:00.000Z", "2030-05-21T21:00:00.000Z");
      await db.update(schema.events).set({ status: "cancelled" }).where(eq(schema.events.id, f.eventId));
      const { emailed, html, sheet } = await approvedAndTold(f);
      expect(emailed).toBe("Not in the Diary");
      expect(html).not.toContain("May 2030");
      expect(sheet).toBeNull();
    });
  });

  it("submits, approves and reopens a real frozen sheet without invoking email", async () => {
    const f = await fixture();
    const availability = await server.inject({ method: "GET", url: `/configurations/${f.configId}/review/available-transitions`, headers: f.headers });
    expect(availability.json<{ data: { internalDemoReviewEligible: boolean } }>().data.internalDemoReviewEligible).toBe(true);
    expect((await post(f, "submit", { notifyTeam: false, note: "Internal rehearsal" })).statusCode).toBe(200);
    expect((await post(f, "start-review")).statusCode).toBe(200);
    const approved = await post(f, "approve", { notifyTeam: false });
    expect(approved.statusCode).toBe(200);
    expect(approved.json<{ data: { notificationPolicy: string } }>().data.notificationPolicy).toBe("suppressed_demo");
    const saved = await state(f);
    expect(saved.config?.reviewStatus).toBe("approved");
    expect(saved.snapshots).toHaveLength(1);
    expect(saved.snapshots[0]?.approvedBy).toBe(f.userId);
    // Approval stores no PDF anywhere, so no public URL is ever recorded.
    expect(saved.snapshots[0]?.pdfUrl).toBeNull();
    expect(saved.history.map(row => row.toStatus)).toEqual(["submitted", "under_review", "approved"]);
    expect(saved.audit).toHaveLength(2);
    expect(saved.audit[1]).toMatchObject({ actorUserId: f.userId, metadata: { notifyTeam: false, eventIds: [f.eventId], transition: "approved" } });
    expect((await assembleSheetDataV2(db, f.configId, "http://127.0.0.1"))?.payload.floorPlan?.objects).toHaveLength(1);
    expect(email).not.toHaveBeenCalled();
  });

  it("freezes the layout's gangway review into the submitted snapshot, as the venue's reviewer reads it (QoL E-03)", async () => {
    const f = await fixture();
    const pinch = {
      id: "gangway:zMin:group-1+wall:zMin",
      widthM: 0.95,
      guidance: { thresholdM: 1.1, source: "Scottish Government, Practical fire safety guidance for existing non-residential premises, ch. 7" },
      gangway: "the window wall",
      location: { kind: "segment", from: { x: -1, z: -5 }, to: { x: 1, z: -5 } },
      pieceIds: ["p-1"],
      sides: ["the window wall", "Table 4's chairs"],
      status: "open",
    };
    await db.update(schema.configurations).set({ metadata: { gangwayReview: { items: [pinch] } } })
      .where(eq(schema.configurations.id, f.configId));
    expect((await post(f, "submit", { notifyTeam: false })).statusCode).toBe(200);
    // A later change to the live layout's review leaves what was submitted as it was.
    await db.update(schema.configurations).set({ metadata: { gangwayReview: { items: [] } } })
      .where(eq(schema.configurations.id, f.configId));
    const [snapshot] = (await state(f)).snapshots;
    const frozen = snapshot?.payload as { readonly gangwayReview?: { readonly items: readonly unknown[] } | null } | undefined;
    expect(frozen?.gangwayReview?.items).toEqual([pinch]);
  });

  it("waits for whoever is moving a phase of its event, and lets them finish: never each waiting on the other", async () => {
    // Its event is reached through a phase alone, as when a phase's layout was frozen from this plan.
    const f = await fixture({ linked: false });
    const phaseId = randomUUID();
    await db.insert(schema.eventPhases).values({ id: phaseId, eventId: f.eventId, spaceId: f.roomId, name: "Setup", sortOrder: 0, durationMinutes: 60 });
    await db.insert(schema.phaseLayoutSnapshots).values({ eventPhaseId: phaseId, configurationId: f.configId });

    // The one who moves the phase holds the event first, as saving a phase and moving a booking both do.
    const mover = await pool.connect();
    try {
      await mover.query("BEGIN");
      await mover.query("SELECT id FROM events WHERE id = $1 FOR UPDATE", [f.eventId]);
      const submitted = post(f, "submit", { notifyTeam: false });
      await expect.poll(async () => (await pool.query<{ waiting: number }>(
        "SELECT count(*)::int AS waiting FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
      )).rows[0]?.waiting, { timeout: 10_000 }).toBe(1);
      await mover.query("UPDATE event_phases SET duration_minutes = 90 WHERE id = $1", [phaseId]);
      await mover.query("COMMIT");
      const answer = await submitted;
      expect(answer.statusCode, answer.body).toBe(200);
    } finally {
      await mover.query("ROLLBACK").catch(() => undefined);
      mover.release();
    }
    expect((await db.select().from(schema.eventPhases).where(eq(schema.eventPhases.id, phaseId)))[0]?.durationMinutes).toBe(90);
    expect((await state(f)).audit[0]).toMatchObject({ metadata: { eventIds: [f.eventId], transition: "submitted" } });
  });

  /** The fixture's layout, owned instead by someone on another venue's team.
   *  Anyone may plan in a venue's room, so another venue's team can. */
  async function ownedElsewhere(f: Fixture, role: string): Promise<Fixture> {
    const elsewhere = randomUUID(), owner = randomUUID();
    await db.insert(schema.venues).values({ id: elsewhere, name: "Another venue", slug: elsewhere, address: "Test only" });
    await db.insert(schema.users).values({ id: owner, venueId: elsewhere, name: "Another team", email: `${owner}@demo.invalid`, role });
    await db.update(schema.configurations).set({ userId: owner }).where(eq(schema.configurations.id, f.configId));
    const token = { id: owner, name: "Another team", email: `${owner}@demo.invalid`, role, venueId: elsewhere };
    return { ...f, userId: owner, headers: { authorization: `Bearer ${JSON.stringify(token)}` } };
  }

  it.each(["staff", "manager", "admin", "hallkeeper", "sales"])("leaves the venue's side of a review to the venue when another venue's %s owns the layout", async role => {
    const venue = await fixture();
    const owner = await ownedElsewhere(venue, role);
    // The owner submits as its planner; taking it into review, deciding and
    // archiving are the venue's.
    expect((await post(owner, "submit")).statusCode).toBe(200);
    expect((await post(owner, "start-review")).statusCode).toBe(409);
    expect((await post(venue, "start-review")).statusCode).toBe(200);
    for (const [action, payload] of [["approve", {}], ["reject", { note: "Not this one." }], ["request-changes", { note: "Move the bar." }]] as const) {
      expect((await post(owner, action, payload)).statusCode, action).toBe(409);
    }
    expect((await post(venue, "approve")).statusCode).toBe(200);
    expect((await post(owner, "archive")).statusCode).toBe(409);
    const saved = await state(venue);
    expect(saved.config?.reviewStatus).toBe("approved");
    expect(saved.snapshots[0]?.approvedBy).toBe(venue.userId);
    expect(saved.history.map(row => [row.toStatus, row.changedBy])).toEqual([
      ["submitted", owner.userId], ["under_review", venue.userId], ["approved", venue.userId],
    ]);
  });

  it("shows the venue's manager the plan submitted for the review they decide", async () => {
    const f = await fixture();
    expect((await post(f, "submit")).statusCode).toBe(200);
    const manager = randomUUID();
    const token = { id: manager, name: "Test manager", email: `${manager}@demo.invalid`, role: "manager", venueId: f.venueId };
    const latest = await server.inject({ method: "GET", url: `/configurations/${f.configId}/snapshot/latest`,
      headers: { authorization: `Bearer ${JSON.stringify(token)}` } });
    expect(latest.statusCode).toBe(200);
    expect(latest.json<{ data: { version: number; approvedAt: string | null } }>().data).toMatchObject({ version: 1, approvedAt: null });
  });

  it("holds a submitted layout against another venue's admin who owns it, and leaves this venue's admin its fix", async () => {
    const venue = await fixture();
    const owner = await ownedElsewhere(venue, "admin");
    expect((await post(owner, "submit")).statusCode).toBe(200);
    const rename = (who: Fixture, name: string) => server.inject({ method: "PATCH", url: `/configurations/${venue.configId}`, headers: who.headers, payload: { name } });
    const held = await rename(owner, "Changed behind the review");
    expect(held.statusCode).toBe(409);
    expect(held.json()).toMatchObject({ code: "CONFIG_LOCKED", reviewStatus: "submitted" });
    // Someone with no part in the layout is refused, and not told its state.
    for (const role of ["admin", "staff"]) {
      const stranger = randomUUID();
      const token = { id: stranger, name: "Stranger", email: `${stranger}@demo.invalid`, role, venueId: randomUUID() };
      const refused = await rename({ ...venue, headers: { authorization: `Bearer ${JSON.stringify(token)}` } }, "Not theirs");
      expect(refused.statusCode, role).toBe(403);
      expect(refused.body, role).not.toContain("submitted");
    }
    // This venue's admin can still make an emergency fix.
    expect((await rename(venue, "Fixed by the venue")).statusCode).toBe(200);
    expect((await state(venue)).config?.name).toBe("Fixed by the venue");
  });

  /** An approved sheet; `booked` books its room from 08:00 with a Setup phase there from 07:00 first. */
  async function approvedFixture(options: { booked?: boolean } = {}) {
    const f = await fixture();
    if (options.booked === true) {
      await db.insert(schema.bookings).values({ venueId: f.venueId, spaceId: f.roomId, eventId: f.eventId, kind: "ink", status: "active",
        title: "DEMO ONLY — booked rehearsal", startsAt: new Date("2026-11-14T08:00:00.000Z"), endsAt: new Date("2026-11-14T10:00:00.000Z") });
      await db.insert(schema.eventPhases).values({ eventId: f.eventId, spaceId: f.roomId, name: "Setup", sortOrder: 0, durationMinutes: 60,
        startsAt: new Date("2026-11-14T07:00:00.000Z") });
    }
    expect((await post(f, "submit", { notifyTeam: false })).statusCode).toBe(200);
    expect((await post(f, "start-review")).statusCode).toBe(200);
    expect((await post(f, "approve", { notifyTeam: false })).statusCode).toBe(200);
    const saved = await state(f);
    const snapshot = saved.snapshots[0];
    const sheet = await assembleSheetDataV2(db, f.configId, "http://127.0.0.1");
    if (snapshot === undefined || sheet === null || sheet.payload.approval === null) {
      throw new Error("Approved fixture must have a real frozen sheet");
    }
    await db.update(schema.configurations).set({ name: "UNREVIEWED LIVE CHANGE", guestCount: 999 })
      .where(eq(schema.configurations.id, f.configId));
    await db.delete(schema.placedObjects).where(eq(schema.placedObjects.configurationId, f.configId));
    return { ...f, snapshot, frozen: sheet.payload };
  }

  it("serves the approved frozen content after live edits, including an actual downloadable PDF", async () => {
    const f = await approvedFixture();
    const response = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/v2`, headers: f.headers });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ data: { config: f.frozen.config, floorPlan: f.frozen.floorPlan, approval: f.frozen.approval } });
    const pdf = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/sheet?download=true`, headers: f.headers });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.headers["cache-control"]).toBe("private, no-store");
    expect(pdf.headers["location"]).toBeUndefined();
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.headers["content-disposition"]).not.toContain("UNREVIEWED");
  });

  it.each(["malformed", "missing", "mismatched-approval", "mismatched-time", "wrong-config"])(
    "refuses JSON and both PDF paths when approved evidence is %s", async defect => {
      const f = await approvedFixture();
      if (defect === "missing") {
        await db.delete(schema.configurationSheetSnapshots).where(eq(schema.configurationSheetSnapshots.id, f.snapshot.id));
      } else {
        const payload = { ...f.frozen,
          ...(defect === "malformed" ? { phases: "invalid frozen schema" } : {}),
          ...(defect === "mismatched-approval" ? { approval: { ...f.frozen.approval, version: f.snapshot.version + 1 } } : {}),
          ...(defect === "mismatched-time" ? { approval: { ...f.frozen.approval, approvedAt: "2000-01-01T00:00:00.000Z" } } : {}),
          ...(defect === "wrong-config" ? { config: { ...f.frozen.config, id: randomUUID() } } : {}),
        };
        await db.update(schema.configurationSheetSnapshots).set({ payload, pdfUrl: "https://example.invalid/old.pdf" })
          .where(eq(schema.configurationSheetSnapshots.id, f.snapshot.id));
      }
      for (const suffix of ["v2", "sheet", "sheet?download=true"]) {
        const response = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/${suffix}`, headers: f.headers });
        expect(response.statusCode, suffix).toBe(503);
        expect(response.json()).toMatchObject({ code: "APPROVED_SNAPSHOT_UNAVAILABLE" });
        expect(response.headers["location"]).toBeUndefined();
        expect(response.headers["cache-control"]).toBe("private, no-store");
        expect(response.body).not.toContain("UNREVIEWED LIVE CHANGE");
      }
    },
  );

  it("preserves a matching frozen approver stamp when the author is renamed", async () => {
    const f = await approvedFixture();
    await db.update(schema.configurationSheetSnapshots).set({ payload: f.frozen })
      .where(eq(schema.configurationSheetSnapshots.id, f.snapshot.id));
    await db.update(schema.users).set({ name: "Changed account name", displayName: "Changed display name" })
      .where(eq(schema.users.id, f.userId));
    const sheet = await assembleSheetDataV2(db, f.configId, "http://127.0.0.1");
    expect(sheet?.payload).toMatchObject({ config: f.frozen.config, floorPlan: f.frozen.floorPlan, approval: f.frozen.approval });
  });

  it.each(["missing", "null"])("backfills legacy %s approval from the same snapshot without changing frozen contents", async field => {
    const f = await approvedFixture();
    const payload: Record<string, unknown> = { ...f.frozen, approval: null };
    if (field === "missing") delete payload["approval"];
    await db.update(schema.configurationSheetSnapshots).set({ payload })
      .where(eq(schema.configurationSheetSnapshots.id, f.snapshot.id));
    const sheet = await assembleSheetDataV2(db, f.configId, "http://127.0.0.1");
    expect(sheet?.payload).toMatchObject({ config: f.frozen.config, floorPlan: f.frozen.floorPlan,
      approval: { version: f.snapshot.version, approvedAt: f.snapshot.approvedAt?.toISOString(), approverName: "Test actor" } });
    expect((await state(f)).snapshots[0]?.payload).toEqual(payload);
  });

  it("binds the PDF and its paper check to the latest approved version, ignoring newer unapproved snapshots", async () => {
    const f = await approvedFixture();
    await db.update(schema.configurationSheetSnapshots).set({ pdfUrl: "https://example.invalid/v1.pdf" })
      .where(eq(schema.configurationSheetSnapshots.id, f.snapshot.id));
    const approvedAt = new Date((f.snapshot.approvedAt?.getTime() ?? 0) + 1000);
    await db.insert(schema.configurationSheetSnapshots).values([
      { configurationId: f.configId, version: 2, sourceHash: "2".repeat(64), createdBy: f.userId,
        payload: { ...f.frozen, config: { ...f.frozen.config, name: "Approved second version" }, approval: null },
        coordinateSpace: "real_m_v1", approvedAt, approvedBy: f.userId, pdfUrl: "https://example.invalid/v2.pdf" },
      { configurationId: f.configId, version: 3, sourceHash: "3".repeat(64), createdBy: f.userId,
        payload: {}, coordinateSpace: "real_m_v1", pdfUrl: "https://example.invalid/unapproved.pdf" },
    ]);
    await db.update(schema.configurations).set({ approvedAt, approvedBy: f.userId })
      .where(eq(schema.configurations.id, f.configId));
    const json = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/v2`, headers: f.headers });
    expect(json.json()).toMatchObject({ data: { config: { name: "Approved second version" }, approval: { version: 2 } } });
    // The printout's QR names v2 by its own fingerprint, never the unapproved v3, and which changes of its lines the copy has.
    expect(json.json<{ data: { paperCheck: { url: string } } }>().data.paperCheck.url)
      .toMatch(/\/sheet-check\?s=[0-9a-f-]{36}&v=2&h=2{16}&l=[0-9a-f]{16}$/u);
    // Each copy is rendered on request so it can print its own time; the
    // approval-time copy in R2 is no longer served (hallkeeper-sheet.ts).
    const pdf = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/sheet`, headers: f.headers });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers["location"]).toBeUndefined();
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it.each(["deleted", "cleared"])("does not fall back to an older approval when the current snapshot is %s", async defect => {
    const f = await approvedFixture();
    const approvedAt = new Date((f.snapshot.approvedAt?.getTime() ?? 0) + 1000);
    const snapshotId = randomUUID();
    await db.insert(schema.configurationSheetSnapshots).values({ id: snapshotId,
      configurationId: f.configId, version: 2, sourceHash: "2".repeat(64), createdBy: f.userId,
      payload: { ...f.frozen, approval: null }, coordinateSpace: "real_m_v1", approvedAt, approvedBy: f.userId });
    await db.update(schema.configurations).set({ approvedAt, approvedBy: f.userId })
      .where(eq(schema.configurations.id, f.configId));
    await db.update(schema.configurationSheetSnapshots).set({ pdfUrl: "https://example.invalid/older-approved.pdf" })
      .where(eq(schema.configurationSheetSnapshots.id, f.snapshot.id));
    if (defect === "deleted") await db.delete(schema.configurationSheetSnapshots).where(eq(schema.configurationSheetSnapshots.id, snapshotId));
    else await db.update(schema.configurationSheetSnapshots).set({ approvedAt: null, approvedBy: null })
      .where(eq(schema.configurationSheetSnapshots.id, snapshotId));
    for (const suffix of ["v2", "sheet", "sheet?download=true"]) {
      const response = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/${suffix}`, headers: f.headers });
      expect(response.statusCode, suffix).toBe(503);
      expect(response.json()).toMatchObject({ code: "APPROVED_SNAPSHOT_UNAVAILABLE" });
      expect(response.headers["location"]).toBeUndefined();
    }
  });

  it("serves a current unapproved sheet after reopening without redirecting to an old approved PDF", async () => {
    const f = await approvedFixture();
    await db.update(schema.configurationSheetSnapshots).set({ pdfUrl: "https://example.invalid/old.pdf" })
      .where(eq(schema.configurationSheetSnapshots.id, f.snapshot.id));
    // Simulate a persisted reopening; this fixture does not claim an approved-to-draft UI transition.
    await db.update(schema.configurations).set({ reviewStatus: "draft", approvedAt: null, approvedBy: null })
      .where(eq(schema.configurations.id, f.configId));
    const json = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/v2`, headers: f.headers });
    expect(json.json()).toMatchObject({ data: { config: { name: "UNREVIEWED LIVE CHANGE" }, approval: null } });
    const pdf = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/sheet`, headers: f.headers });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers["location"]).toBeUndefined();
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
  });

  it("counts the approved sheet's rows and marks for the Day Board, whatever the live layout now holds", async () => {
    const f = await approvedFixture({ booked: true });
    const rows = f.frozen.phases.flatMap((phase) => phase.zones.flatMap((zone) => zone.rows));
    const [first] = rows;
    if (first === undefined) throw new Error("The approved fixture must have a row");
    // One mark on the approved sheet's row, one left on a row it does not have,
    // both for the event the Day Board asks about (ticks belong to an event).
    await db.insert(schema.hallkeeperProgress).values([
      { configId: f.configId, eventId: f.eventId, rowKey: first.key, checkedBy: f.userId },
      { configId: f.configId, eventId: f.eventId, rowKey: "furniture|Centre|Removed trestle|0", checkedBy: f.userId },
    ]);
    const response = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/summary?eventId=${f.eventId}&setupFrom=true`, headers: f.headers });
    expect(response.statusCode).toBe(200);
    expect(response.json<{ data: unknown }>().data).toEqual({
      configId: f.configId,
      // The booking's start is when guests come in, and with no planner's final
      // time the room is ready then: never at 07:00, when the Setup phase opens
      // the window (timing.setupBy), which the summary carries as setupFrom
      // when the Day Board asks for it.
      readyBy: "2026-11-14T08:00:00.000Z",
      eventStart: "2026-11-14T08:00:00.000Z",
      setupFrom: "2026-11-14T07:00:00.000Z",
      total: rows.length,
      checked: 1,
    });
    // Unasked, or asked in words the route does not read, it answers in the
    // shape older web code knows, key for key: that code's summary schema is
    // strict, and a Day Board left open would otherwise freeze its line.
    for (const query of ["", "&setupFrom=false", "&setupFrom=yes"]) {
      const older = await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/summary?eventId=${f.eventId}${query}`, headers: f.headers });
      expect(older.statusCode, query).toBe(200);
      expect(older.json<{ data: unknown }>().data, query).toEqual({
        configId: f.configId,
        readyBy: "2026-11-14T08:00:00.000Z",
        eventStart: "2026-11-14T08:00:00.000Z",
        total: rows.length,
        checked: 1,
      });
    }
  });

  it("preserves authentication and tenant denial ahead of unavailable approved evidence", async () => {
    const f = await approvedFixture();
    const other = await fixture();
    await db.update(schema.configurationSheetSnapshots).set({ payload: {} })
      .where(eq(schema.configurationSheetSnapshots.id, f.snapshot.id));
    for (const suffix of ["v2", "sheet?download=true", "summary"]) {
      expect((await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/${suffix}` })).statusCode).toBe(401);
      expect((await server.inject({ method: "GET", url: `/hallkeeper/${f.configId}/${suffix}`, headers: other.headers })).statusCode).toBe(403);
    }
  });

  it.each([
    { role: "planner" }, { public: true }, { name: "Real event DEMO ONLY - text" },
    // Every persisted visibility but private: migration 0073's CHECK admits
    // only private, staff and public, so no other value can reach this route.
    { eventName: "Real event" }, { linked: false }, { visibility: "public" }, { visibility: "staff" },
  ])("rejects suppression outside its persisted role/scope: %j", async options => {
    const f = await fixture(options);
    const response = await post(f, "submit", { notifyTeam: false });
    expect(response.statusCode).toBe(403);
    expect(await state(f)).toMatchObject({ config: { reviewStatus: "draft" }, snapshots: [], history: [], audit: [] });
    expect(email).not.toHaveBeenCalled();
  });

  it("lists each pending review with its room, planner, event date and the move that put it in its stage (roadmap X2)", async () => {
    const f = await fixture({ name: "Real plan", eventName: "Real event" });
    const otherRoom = randomUUID();
    await db.insert(schema.spaces).values({ id: otherRoom, venueId: f.venueId, name: "Other room", slug: "other-room",
      widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }] });
    const at = (iso: string): Date => new Date(iso);
    const booking = (spaceId: string, kind: "prospect" | "hold" | "ink", startsAt: string,
      extra: Partial<typeof schema.bookings.$inferInsert> = {}): typeof schema.bookings.$inferInsert => ({
      venueId: f.venueId, spaceId, eventId: f.eventId, kind, title: `Booking ${kind}`, startsAt: at(startsAt),
      endsAt: new Date(at(startsAt).getTime() + 4 * 3_600_000), ...(kind === "hold" ? { rank: 1 } : {}), ...extra,
    });
    await db.insert(schema.bookings).values([
      // Not the event: a pipeline prospect, a released hold, a deleted row and
      // another room, each earlier than the booking that is.
      booking(f.roomId, "prospect", "2030-03-01T18:00:00.000Z"),
      booking(f.roomId, "hold", "2030-03-02T18:00:00.000Z", { status: "released" }),
      booking(f.roomId, "ink", "2030-03-03T18:00:00.000Z", { deletedAt: new Date() }),
      booking(otherRoom, "ink", "2030-03-04T18:00:00.000Z"),
      booking(f.roomId, "hold", "2030-03-07T18:00:00.000Z"),
      booking(f.roomId, "ink", "2030-03-09T18:00:00.000Z"),
    ]);
    expect((await post(f, "submit")).statusCode).toBe(200);
    expect((await post(f, "start-review")).statusCode).toBe(200);
    const [started] = (await state(f)).history.filter((row) => row.toStatus === "under_review");

    const response = await server.inject({ method: "GET", url: "/configurations/reviews/pending", headers: f.headers });
    expect(response.statusCode).toBe(200);
    const entries = response.json<{ data: { entries: Record<string, unknown>[] } }>().data.entries;
    expect(entries.find((entry) => entry["id"] === f.configId)).toMatchObject({
      reviewStatus: "under_review",
      venueName: "Disposable venue",
      spaceName: "Room",
      plannerName: "Test actor",
      eventStartsAt: "2030-03-07T18:00:00.000Z",
      stageSince: started?.createdAt.toISOString(),
      stageByName: "Test actor",
    });

    // A layout no event holds a room for has no date, and none is invented.
    const unlinked = await fixture({ name: "Unlinked plan", eventName: "Unlinked event", linked: false });
    expect((await post(unlinked, "submit")).statusCode).toBe(200);
    const listed = (await server.inject({ method: "GET", url: "/configurations/reviews/pending", headers: unlinked.headers }))
      .json<{ data: { entries: Record<string, unknown>[] } }>().data.entries;
    expect(listed.find((entry) => entry["id"] === unlinked.configId)).toMatchObject({
      reviewStatus: "submitted", spaceName: "Room", plannerName: "Test actor", eventStartsAt: null, stageByName: "Test actor",
    });
  });

  it("names each layout's own venue to somebody who sees every venue, and shows a venue's reviewers theirs alone", async () => {
    const north = { ...await fixture({ name: "Winter dinner", eventName: "Winter dinner" }), venueName: "North Hall" };
    const south = { ...await fixture({ name: "Winter dinner", eventName: "Winter dinner" }), venueName: "South Hall" };
    for (const f of [north, south]) {
      await db.update(schema.venues).set({ name: f.venueName }).where(eq(schema.venues.id, f.venueId));
      expect((await post(f, "submit")).statusCode).toBe(200);
    }
    const pending = async (headers: Fixture["headers"]): Promise<Record<string, unknown>[]> => {
      const response = await server.inject({ method: "GET", url: "/configurations/reviews/pending", headers });
      expect(response.statusCode).toBe(200);
      return response.json<{ data: { entries: Record<string, unknown>[] } }>().data.entries;
    };

    const overseer = randomUUID();
    const token = { id: overseer, name: "Test overseer", email: `${overseer}@example.test`, role: "admin", platformRole: "admin", venueId: null };
    const everyVenue = await pending({ authorization: `Bearer ${JSON.stringify(token)}` });
    for (const f of [north, south]) {
      expect(everyVenue.find((entry) => entry["id"] === f.configId), f.venueName)
        .toMatchObject({ name: "Winter dinner", venueId: f.venueId, venueName: f.venueName });
    }

    for (const [own, other] of [[north, south], [south, north]] as const) {
      const listed = await pending(own.headers);
      expect(listed.map((entry) => entry["id"]), own.venueName).toContain(own.configId);
      expect(listed.map((entry) => entry["id"]), own.venueName).not.toContain(other.configId);
      for (const entry of listed) expect(entry).toMatchObject({ venueId: own.venueId, venueName: own.venueName });
    }
  });

  it("dates a layout in review by the booking still to come, and by the last one once all are over", async () => {
    const submitted = async (name: string, days: readonly string[]): Promise<Fixture> => {
      const f = await fixture({ name: `${name} plan`, eventName: `${name} event` });
      await db.insert(schema.bookings).values(days.map((startsAt) => ({
        venueId: f.venueId, spaceId: f.roomId, eventId: f.eventId, kind: "ink" as const, title: `${name} booking`,
        startsAt: new Date(startsAt), endsAt: new Date(Date.parse(startsAt) + 4 * 3_600_000),
      })));
      expect((await post(f, "submit")).statusCode).toBe(200);
      return f;
    };
    const dateOnTheDesk = async (f: Fixture): Promise<unknown> => {
      const response = await server.inject({ method: "GET", url: "/configurations/reviews/pending", headers: f.headers });
      expect(response.statusCode).toBe(200);
      return response.json<{ data: { entries: Record<string, unknown>[] } }>().data.entries
        .find((entry) => entry["id"] === f.configId)?.["eventStartsAt"];
    };

    const returning = await submitted("Returning", ["2020-03-07T18:00:00.000Z", "2030-03-09T18:00:00.000Z"]);
    expect(await dateOnTheDesk(returning)).toBe("2030-03-09T18:00:00.000Z");
    // Written later day first: the order is the desk's own, not the one they were booked in.
    const past = await submitted("Past", ["2020-03-09T18:00:00.000Z", "2020-03-07T18:00:00.000Z"]);
    expect(await dateOnTheDesk(past)).toBe("2020-03-09T18:00:00.000Z");
    // One that is running now is not over yet.
    const anHourAgo = new Date(Date.now() - 3_600_000).toISOString();
    const running = await submitted("Running", ["2030-03-09T18:00:00.000Z", anHourAgo]);
    expect(await dateOnTheDesk(running)).toBe(anHourAgo);
  });

  it("rejects missing auth and a string false at runtime", async () => {
    const f = await fixture();
    expect((await server.inject({ method: "POST", url: `/configurations/${f.configId}/review/submit`, payload: { notifyTeam: false } })).statusCode).toBe(401);
    expect((await post(f, "submit", { notifyTeam: "false" })).statusCode).toBe(400);
    expect((await state(f)).snapshots).toHaveLength(0);
  });

  it("does not let configuration ownership grant foreign venue staff suppression", async () => {
    const f = await fixture();
    const foreign = randomUUID();
    await db.insert(schema.venues).values({ id: foreign, name: "Foreign test venue", slug: foreign, address: "Test" });
    await db.update(schema.users).set({ venueId: foreign }).where(eq(schema.users.id, f.userId));
    const token = { id: f.userId, email: "fixture@demo.invalid", role: "staff", venueId: foreign };
    const response = await server.inject({ method: "POST", url: `/configurations/${f.configId}/review/submit`,
      headers: { authorization: `Bearer ${JSON.stringify(token)}` }, payload: { notifyTeam: false } });
    expect(response.statusCode).toBe(403);
    expect((await state(f)).snapshots).toHaveLength(0);
    expect(email).not.toHaveBeenCalled();
  });

  it("rejects an equally named demo event in a foreign venue", async () => {
    const f = await fixture();
    const venueId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "Foreign test venue", slug: venueId, address: "Test" });
    await db.update(schema.events).set({ venueId }).where(eq(schema.events.id, f.eventId));
    expect((await post(f, "submit", { notifyTeam: false })).statusCode).toBe(403);
    expect(email).not.toHaveBeenCalled();
  });

  it.each(["rename", "link"])("rechecks persisted scope after a concurrent %s while waiting for the config lock", async change => {
    const f = await fixture();
    const blocker = await pool.connect();
    await blocker.query("BEGIN");
    try {
      await blocker.query("SELECT id FROM configurations WHERE id=$1 FOR UPDATE", [f.configId]);
      const response = post(f, "submit", { notifyTeam: false }).then(value => value);
      await expect.poll(async () => Number((await pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock'",
      )).rows[0]?.count)).toBeGreaterThan(0);
      if (change === "rename") await blocker.query("UPDATE configurations SET name='Actual event' WHERE id=$1", [f.configId]);
      else {
        const realEvent = randomUUID();
        await blocker.query("INSERT INTO events(id,venue_id,name) VALUES($1,$2,'Actual event')", [realEvent, f.venueId]);
        await blocker.query("INSERT INTO event_configuration_links(event_id,configuration_id,link_type) VALUES($1,$2,'variant_configuration')", [realEvent, f.configId]);
      }
      await blocker.query("COMMIT");
      expect((await response).statusCode).toBe(403);
      expect((await state(f)).snapshots).toHaveLength(0);
      expect(email).not.toHaveBeenCalled();
    } finally { await blocker.query("ROLLBACK"); blocker.release(); }
  });

  it.each(["variant", "phase"])("rejects a hidden real event association through %s", async kind => {
    const f = await fixture();
    const realEvent = randomUUID();
    await db.insert(schema.events).values({ id: realEvent, venueId: f.venueId, name: "Real event" });
    if (kind === "variant") await db.insert(schema.layoutVariants).values({ eventId: realEvent, configurationId: f.configId, name: "Real variant" });
    else {
      const phaseId = randomUUID();
      await db.insert(schema.eventPhases).values({ id: phaseId, eventId: realEvent, spaceId: f.roomId, name: "Real dinner", templateKey: "dinner", sortOrder: 0 });
      await db.insert(schema.phaseLayoutSnapshots).values({ eventPhaseId: phaseId, configurationId: f.configId });
    }
    expect((await post(f, "submit", { notifyTeam: false })).statusCode).toBe(403);
    expect(email).not.toHaveBeenCalled();
  });

  async function rejectAudit(action: () => Promise<void>) {
    await pool.query("CREATE OR REPLACE FUNCTION reject_demo_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Deliberate isolated audit failure'; END $$");
    await pool.query("CREATE TRIGGER reject_demo_audit BEFORE INSERT ON general_audit_log FOR EACH ROW EXECUTE FUNCTION reject_demo_audit()");
    try { await action(); } finally { await pool.query("DROP TRIGGER reject_demo_audit ON general_audit_log"); }
  }
  it("rolls back the new snapshot and review when suppression audit fails", async () => {
    const f = await fixture();
    await rejectAudit(async () => {
      expect((await post(f, "submit", { notifyTeam: false })).statusCode).toBe(500);
    });
    expect(await state(f)).toMatchObject({ config: { reviewStatus: "draft" }, snapshots: [], history: [], audit: [] });
    expect(email).not.toHaveBeenCalled();
  });
  it("rolls back snapshot approval, mirror and history when suppression audit fails", async () => {
    const f = await fixture();
    await post(f, "submit", { notifyTeam: false }); await post(f, "start-review");
    await rejectAudit(async () => {
      expect((await post(f, "approve", { notifyTeam: false })).statusCode).toBe(500);
    });
    const saved = await state(f);
    expect(saved.config).toMatchObject({ reviewStatus: "under_review", approvedAt: null });
    expect(saved.snapshots[0]?.approvedAt).toBeNull();
    expect(saved.history).toHaveLength(2); expect(saved.audit).toHaveLength(1);
    expect(email).not.toHaveBeenCalled();
  });
});
