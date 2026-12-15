import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { count, eq } from "drizzle-orm";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  EventDayIssueSchema,
  EventDayOpsBoardSchema,
  EventDaySafeTextSchema,
  STAFF_WORDS_AS_WRITTEN,
  STAFF_WORDS_HEADER,
  safePlanningLanguage,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { eventDayEventRoutes, eventDayOpsTaskRoutes } from "../routes/event-day-ops.js";

// ---------------------------------------------------------------------------
// Staff's own words on the event day, and a report sent again, through the
// real routes and service on real rows.
//
// An issue's detail and a task's note are what staff write to each other:
// not held to the rule that stops the venue making claims in public (the
// owner's decision of 5 December 2026), so they are stored as written and
// served so to a page that asks for them (the staff-words header). A page
// from before reads an issue's detail with that rule and refuses a whole
// board over one detail it fails, and a tablet can keep yesterday's page open
// all day: so any reader that does not ask is given the detail in the
// house's public wording, which these cases read with that older page's own
// schema.
//
// A report whose answer never came is queued and sent again. It carries the
// id the device made for it, and the primary key recognises it: one issue,
// one board line, one change-feed copy and its notices, however often or
// however close together it is sent. An id another event holds is refused.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Event-day staff-words tests require the explicit disposable platform database");
  }
}

/** An issue and the board as a page from before staff's own words reads them. */
const OlderPageIssueSchema = EventDayIssueSchema.extend({ detail: EventDaySafeTextSchema });
const OlderPageBoardSchema = EventDayOpsBoardSchema.extend({ issues: z.array(OlderPageIssueSchema) });

/** Words the public-wording rule refuses, as a hallkeeper writes them. */
const WORDS = "Supplier says the drapes are fire approved but has no certificate on site.";

/** A case that waits for a report to reach a held issue's id: on a loaded
 *  runner reaching it has taken seconds (the replay suite beside this one), so
 *  such a case may take longer than the suite's ten. */
const LOCK_WAIT_CASE_MS = 30_000;

interface Answer {
  readonly statusCode: number;
  readonly body: {
    readonly data?: unknown;
    readonly error?: string;
    readonly code?: string;
  };
}

interface Recorded {
  readonly issues: number;
  readonly statusUpdates: number;
  readonly planChanges: number;
  readonly notifications: number;
}

describe.skipIf(target === undefined)("staff's own words, and a report sent again, on the migrated disposable database", () => {
  let pool: Pool;
  let lockPool: Pool;
  let db: Database;
  let server: FastifyInstance;
  const applicationName = `event_day_staff_words_${randomUUID()}`;
  const venueId = randomUUID();
  const otherVenueId = randomUUID();
  const spaceId = randomUUID();
  const configId = randomUUID();
  const hallkeeperId = randomUUID();
  const outsiderId = randomUUID();
  let sheetVersion = 0;

  /** A signed-in person: no address, only a label the change feed can name. */
  function authFor(id: string, atVenue: string): Record<string, string> {
    return {
      authorization: `Bearer ${JSON.stringify({ id, email: `TEST ONLY person ${id}`, role: "hallkeeper", platformRole: "none", venueId: atVenue })}`,
    };
  }

  async function newEvent(atVenue = venueId): Promise<string> {
    const eventId = randomUUID();
    await db.insert(schema.events).values({
      id: eventId, venueId: atVenue, createdBy: hallkeeperId, name: "TEST ONLY staff-words dinner", guestCount: 80,
      startsAt: new Date("2026-12-15T18:00:00Z"), endsAt: new Date("2026-12-15T23:00:00Z"),
    });
    return eventId;
  }

  async function newTask(): Promise<{ readonly taskId: string; readonly eventId: string }> {
    const eventId = await newEvent();
    const sheetId = randomUUID();
    const packId = randomUUID();
    const taskId = randomUUID();
    sheetVersion += 1;
    await db.insert(schema.configurationSheetSnapshots).values({
      id: sheetId, configurationId: configId, version: sheetVersion, payload: {}, sourceHash: "e".repeat(64),
    });
    await db.insert(schema.handoffPacks).values({
      id: packId, eventId, configId, snapshotId: sheetId, snapshotHash: "e".repeat(64),
      sourceLabel: "TEST ONLY approved plan", summary: "TEST ONLY pack",
    });
    await db.insert(schema.opsTasks).values({
      id: taskId, handoffPackId: packId, kind: "setup", title: "TEST ONLY hang the drapes", detail: "TEST ONLY behind the stage.",
    });
    return { taskId, eventId };
  }

  /** A request as a page sends it: asking for staff's words as written, or
   *  not, as a page from before does not. */
  async function send(
    method: "POST" | "PATCH" | "GET",
    url: string,
    opts: { readonly payload?: Record<string, unknown>; readonly asWritten: boolean; readonly as?: Record<string, string> },
  ): Promise<Answer> {
    const headers = { ...(opts.as ?? authFor(hallkeeperId, venueId)), ...(opts.asWritten ? { [STAFF_WORDS_HEADER]: STAFF_WORDS_AS_WRITTEN } : {}) };
    const response = await server.inject({ method, url, headers, ...(opts.payload === undefined ? {} : { payload: opts.payload }) });
    return { statusCode: response.statusCode, body: response.json<Answer["body"]>() };
  }

  async function storedDetail(issueId: string): Promise<string | undefined> {
    const [row] = await db.select({ detail: schema.eventDayIssues.detail }).from(schema.eventDayIssues).where(eq(schema.eventDayIssues.id, issueId));
    return row?.detail;
  }

  async function recorded(eventId: string): Promise<Recorded> {
    const [issues] = await db.select({ n: count() }).from(schema.eventDayIssues).where(eq(schema.eventDayIssues.eventId, eventId));
    const [updates] = await db.select({ n: count() }).from(schema.opsStatusUpdates).where(eq(schema.opsStatusUpdates.eventId, eventId));
    const [changes] = await db.select({ n: count() }).from(schema.eventPlanChanges).where(eq(schema.eventPlanChanges.eventId, eventId));
    const [notices] = await db.select({ n: count() }).from(schema.eventPlanNotifications).where(eq(schema.eventPlanNotifications.eventId, eventId));
    return { issues: issues?.n ?? -1, statusUpdates: updates?.n ?? -1, planChanges: changes?.n ?? -1, notifications: notices?.n ?? -1 };
  }

  /** Waits until one of the route's connections is queued on a lock. */
  async function lockWaiter(): Promise<void> {
    const deadline = Date.now() + 20_000;
    for (;;) {
      const result = await lockPool.query<{ n: number }>(
        "SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
        [applicationName],
      );
      if ((result.rows[0]?.n ?? 0) >= 1) return;
      if (Date.now() > deadline) throw new Error("The report never reached the held issue's id");
      await new Promise((resolve) => { setTimeout(resolve, 25); });
    }
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 4,
      options: "-c statement_timeout=30000 -c lock_timeout=25000" });
    lockPool = new Pool({ connectionString: target, application_name: `${applicationName}_holder`, max: 2,
      options: "-c statement_timeout=15000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    await db.insert(schema.venues).values([
      { id: venueId, name: "TEST ONLY staff-words venue", slug: venueId, address: "Disposable fixture" },
      { id: otherVenueId, name: "TEST ONLY other venue", slug: otherVenueId, address: "Disposable fixture" },
    ]);
    await db.insert(schema.users).values([
      { id: hallkeeperId, name: "TEST ONLY hallkeeper", email: `TEST ONLY person ${hallkeeperId}`, role: "hallkeeper", venueId },
      { id: outsiderId, name: "TEST ONLY other venue's hallkeeper", email: `TEST ONLY person ${outsiderId}`, role: "hallkeeper", venueId: otherVenueId },
    ]);
    await db.insert(schema.spaces).values({ id: spaceId, venueId, name: "TEST ONLY hall", slug: spaceId, widthM: "10", lengthM: "21", heightM: "8",
      floorPlanOutline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 21 }, { x: 0, y: 21 }] });
    await db.insert(schema.configurations).values({ id: configId, venueId, spaceId, name: "TEST ONLY staff-words layout", layoutStyle: "dinner-rounds" });
    server = Fastify();
    await server.register(eventDayEventRoutes, { db, prefix: "/events" });
    await server.register(eventDayOpsTaskRoutes, { db, prefix: "/ops-tasks" });
    await server.ready();
  }, 60000);

  afterAll(async () => {
    await server?.close();
    await lockPool?.end();
    await pool?.end();
  });

  it("keeps an issue in staff's own words as written, and serves it so to a page that asks", async () => {
    const eventId = await newEvent();

    const logged = await send("POST", `/events/${eventId}/issues`, { payload: { title: "Stage drapes", detail: WORDS, severity: "attention" }, asWritten: true });

    expect(logged.statusCode).toBe(201);
    const issue = EventDayIssueSchema.parse(logged.body.data);
    expect(issue.detail).toBe(WORDS);
    expect(await storedDetail(issue.id)).toBe(WORDS);
    const board = await send("GET", `/events/${eventId}/ops-board`, { asWritten: true });
    expect(board.statusCode).toBe(200);
    expect(EventDayOpsBoardSchema.parse(board.body.data).issues.find((held) => held.id === issue.id)?.detail).toBe(WORDS);
  });

  it("gives a page that does not ask the same issue in words an older page reads, on the board and in answers, and changes nothing stored", async () => {
    const eventId = await newEvent();
    const logged = await send("POST", `/events/${eventId}/issues`, { payload: { title: "Stage drapes", detail: WORDS, severity: "urgent" }, asWritten: true });
    const issueId = EventDayIssueSchema.parse(logged.body.data).id;
    // Long enough that the public wording would pass the 4,000 characters.
    const long = `${WORDS} ${"Checked again at the loading bay. ".repeat(120)}`.slice(0, 4000).trim();
    expect(safePlanningLanguage(long).length).toBeGreaterThan(4000);
    const longId = EventDayIssueSchema.parse((await send("POST", `/events/${eventId}/issues`, { payload: { title: "Long report", detail: long }, asWritten: true })).body.data).id;

    const board = await send("GET", `/events/${eventId}/ops-board`, { asWritten: false });
    expect(board.statusCode).toBe(200);
    const read = OlderPageBoardSchema.safeParse(board.body.data);
    expect(read.success).toBe(true);
    expect(read.data?.issues.find((held) => held.id === issueId)?.detail).toBe(safePlanningLanguage(WORDS));
    expect(read.data?.issues.find((held) => held.id === longId)?.detail.length).toBeLessThanOrEqual(4000);

    // The older page's own presses on that issue are answered in words it reads too.
    const resolved = await send("PATCH", `/events/${eventId}/issues/${issueId}`, { payload: { status: "resolved" }, asWritten: false });
    expect(resolved.statusCode).toBe(200);
    expect(OlderPageIssueSchema.safeParse(resolved.body.data).success).toBe(true);
    const sentAgain = await send("POST", `/events/${eventId}/issues`, { payload: { id: issueId, title: "Stage drapes", detail: WORDS }, asWritten: false });
    expect(OlderPageIssueSchema.safeParse(sentAgain.body.data).success).toBe(true);

    // What the staff wrote is kept as written.
    expect(await storedDetail(issueId)).toBe(WORDS);
    expect(await storedDetail(longId)).toBe(long);
  });

  it("keeps a task's note in staff's own words", async () => {
    const { taskId } = await newTask();
    const note = "Drapes not fire approved yet; waiting on the supplier.";

    const ticked = await send("PATCH", `/ops-tasks/${taskId}/status`, { payload: { status: "blocked", idempotencyKey: `block-${taskId}`, note }, asWritten: true });

    expect(ticked.statusCode).toBe(200);
    const [completion] = await db.select({ note: schema.taskCompletionEvents.note }).from(schema.taskCompletionEvents)
      .where(eq(schema.taskCompletionEvents.opsTaskId, taskId));
    expect(completion?.note).toBe(note);
  });

  it("logs a report sent again under its own id once: one issue, one board line, one change-feed copy and its notices", async () => {
    const eventId = await newEvent();
    const id = randomUUID();
    const report = { id, title: "Lift", detail: "Use the north stair.", severity: "urgent" };

    const first = await send("POST", `/events/${eventId}/issues`, { payload: report, asWritten: true });
    const once = await recorded(eventId);
    const again = await send("POST", `/events/${eventId}/issues`, { payload: report, asWritten: true });

    expect(first.statusCode).toBe(201);
    expect(again.statusCode).toBe(200);
    expect(EventDayIssueSchema.parse(again.body.data)).toEqual(EventDayIssueSchema.parse(first.body.data));
    expect(EventDayIssueSchema.parse(first.body.data).id).toBe(id);
    expect(once).toEqual({ issues: 1, statusUpdates: 1, planChanges: 1, notifications: 2 });
    expect(await recorded(eventId)).toEqual(once);
  });

  it("answers a report that arrives while its first send is still being written with that issue, and writes nothing more", async () => {
    const eventId = await newEvent();
    const id = randomUUID();
    const holder = await lockPool.connect();
    let committed = false;
    try {
      // The first send, part way: its issue written, not yet committed.
      await holder.query("BEGIN");
      await holder.query(
        "INSERT INTO event_day_issues (id, event_id, title, detail, severity, source, reported_by) VALUES ($1, $2, 'Lift', 'Use the north stair.', 'urgent', 'hallkeeper', $3)",
        [id, eventId, hallkeeperId],
      );
      const second = send("POST", `/events/${eventId}/issues`, { payload: { id, title: "Lift", detail: "Use the north stair.", severity: "urgent" }, asWritten: true });
      await lockWaiter();
      await holder.query("COMMIT");
      committed = true;

      const answer = await second;
      expect(answer.statusCode).toBe(200);
      expect(EventDayIssueSchema.parse(answer.body.data).id).toBe(id);
      // The route wrote no second issue, board line or change-feed copy.
      expect(await recorded(eventId)).toEqual({ issues: 1, statusUpdates: 0, planChanges: 0, notifications: 0 });
    } finally {
      if (!committed) await holder.query("ROLLBACK");
      holder.release();
    }
  }, LOCK_WAIT_CASE_MS);

  it("logs a report whose first send was rolled back while it waited", async () => {
    const eventId = await newEvent();
    const id = randomUUID();
    const holder = await lockPool.connect();
    let ended = false;
    try {
      await holder.query("BEGIN");
      await holder.query(
        "INSERT INTO event_day_issues (id, event_id, title, detail, severity, source, reported_by) VALUES ($1, $2, 'Lift', 'Use the north stair.', 'urgent', 'hallkeeper', $3)",
        [id, eventId, hallkeeperId],
      );
      const second = send("POST", `/events/${eventId}/issues`, { payload: { id, title: "Lift", detail: "Use the north stair.", severity: "urgent" }, asWritten: true });
      await lockWaiter();
      await holder.query("ROLLBACK");
      ended = true;

      const answer = await second;
      expect(answer.statusCode).toBe(201);
      expect(await recorded(eventId)).toEqual({ issues: 1, statusUpdates: 1, planChanges: 1, notifications: 2 });
    } finally {
      if (!ended) await holder.query("ROLLBACK");
      holder.release();
    }
  }, LOCK_WAIT_CASE_MS);

  it("refuses an id another venue's event holds, writes nothing, and shows nothing of that issue", async () => {
    const eventId = await newEvent();
    const theirEventId = await newEvent(otherVenueId);
    const theirs = await send("POST", `/events/${theirEventId}/issues`, {
      payload: { id: randomUUID(), title: "Their private matter", detail: "Kept to their own team.", severity: "attention" },
      asWritten: true,
      as: authFor(outsiderId, otherVenueId),
    });
    expect(theirs.statusCode).toBe(201);
    const theirId = EventDayIssueSchema.parse(theirs.body.data).id;

    const refused = await send("POST", `/events/${eventId}/issues`, { payload: { id: theirId, title: "Lift", detail: "Use the north stair." }, asWritten: true });

    expect(refused.statusCode).toBe(409);
    expect(refused.body).toEqual({ error: "This issue's id is already in use.", code: "ISSUE_ID_TAKEN" });
    expect(await recorded(eventId)).toEqual({ issues: 0, statusUpdates: 0, planChanges: 0, notifications: 0 });
    expect(await storedDetail(theirId)).toBe("Kept to their own team.");
    // And their hallkeeper cannot send a report to this venue's event at all.
    const outsider = await send("POST", `/events/${eventId}/issues`, {
      payload: { id: randomUUID(), title: "Lift", detail: "Use the north stair." }, asWritten: true, as: authFor(outsiderId, otherVenueId),
    });
    expect(outsider.statusCode).toBe(403);
    expect(await recorded(eventId)).toEqual({ issues: 0, statusUpdates: 0, planChanges: 0, notifications: 0 });
  });
});
