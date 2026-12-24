import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { asc, count, eq } from "drizzle-orm";
import { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  EventDayIssueSchema,
  EventDayOpsBoardSchema,
  EventDaySafeTextSchema,
  OpsTaskSchema,
  PUBLIC_CLAIM_PHRASES,
  STAFF_WORDS_AS_WRITTEN,
  STAFF_WORDS_HEADER,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { registerErrorNormalizer } from "../middleware/error-normalizer.js";
import { eventDayEventRoutes, eventDayOpsTaskRoutes } from "../routes/event-day-ops.js";

// ---------------------------------------------------------------------------
// Staff's own words on the event day, and a report sent again, through the
// real routes, the house error envelope and real rows.
//
// An issue's title and detail, a task's title and note, and the board's notes
// and status lines built from them are what staff write to each other: not
// held to the rule that stops the venue making claims in public (the owner's
// decision of 5 December 2026), and never reworded. In two steps: the first
// READS them, while the inputs still refused the rule's phrases in an issue's
// detail and a task's note; the second takes them on the way in too. So most
// details and notes here are stored directly, as rows the first step must
// read whichever step wrote them, and the API must read them: for a
// page that asks (the staff-words header) as written everywhere on the board;
// for a page from before, which carries the rule, the same words with each
// phrase held together, read here with that page's own schema. Titles never
// had the rule on the way in, so they go through the real routes, and the
// status lines they make are stored held together, which the API as it was
// before can still read. Nothing built from staff's words may throw.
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
const OlderPageBoardSchema = EventDayOpsBoardSchema.extend({
  issues: z.array(OlderPageIssueSchema),
  escalationNotes: z.array(EventDaySafeTextSchema),
});

/** Words the public-wording rule refuses, as a hallkeeper writes them. */
const WORDS = "Supplier says the drapes are fire approved but has no certificate on site.";
/** A warning the house's public rewording used to turn round. */
const TURNED = "Side ramp is not guaranteed accessible today, use the main door.";
/** Words the rewording could not clear: it left a phrase its rule refuses, and threw. */
const UNCLEARED = "Truss is legally compliant safe working load still unknown, no certificate on site.";
/** A title with two of the rule's phrases, one beginning inside the other. */
const TITLE = "Ramp not guaranteed accessible, side doors not fire approved for occupancy";

/** A case that waits for a report to reach a held issue's id: on a loaded
 *  runner reaching it has taken seconds (the replay suite beside this one), so
 *  such a case may take longer than the suite's ten. */
const LOCK_WAIT_CASE_MS = 30_000;

/** The words a person reads, whatever space or hyphen characters carry them. */
function asRead(text: string): string {
  return text.replace(/\u00a0/gu, " ").replace(/\u2011/gu, "-");
}

/** Text made of the rule's own phrases thrown together at random, the same
 *  every run: any case, doubled, run into one another, at either end. */
function generatedWords(seed: number, count: number, limit: number): readonly string[] {
  let state = seed >>> 0;
  const next = (n: number): number => {
    state ^= state << 13; state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5; state >>>= 0;
    return state % n;
  };
  const between = ["", " ", " ", ", ", " not ", " safe ", " ready ", "\n", "-", " and "];
  return Array.from({ length: count }, () => {
    const parts: string[] = [];
    const pieces = 1 + next(6);
    for (let piece = 0; piece < pieces; piece += 1) {
      const phrase = PUBLIC_CLAIM_PHRASES[next(PUBLIC_CLAIM_PHRASES.length)] ?? "fire approved";
      const casing = next(3);
      parts.push(casing === 0 ? phrase.toUpperCase() : casing === 1 ? phrase : `${phrase.charAt(0).toUpperCase()}${phrase.slice(1)}`);
      parts.push(between[next(between.length)] ?? " ");
    }
    const text = parts.join("").slice(0, limit).trim();
    return text.length === 0 ? "fire approved" : text;
  });
}

interface Answer {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string | string[] | number | undefined>>;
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

  async function newTask(title = "TEST ONLY hang the drapes"): Promise<{ readonly taskId: string; readonly eventId: string }> {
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
    await db.insert(schema.opsTasks).values({ id: taskId, handoffPackId: packId, kind: "setup", title, detail: "TEST ONLY behind the stage." });
    return { taskId, eventId };
  }

  /** An issue as the next step stores it: its detail in staff's own words. */
  async function storedIssue(eventId: string, title: string, detail: string): Promise<string> {
    const [row] = await db.insert(schema.eventDayIssues).values({
      eventId, title, detail, status: "open", severity: "urgent", source: "hallkeeper", reportedBy: hallkeeperId,
    }).returning({ id: schema.eventDayIssues.id });
    if (row === undefined) throw new Error("issue fixture not stored");
    return row.id;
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
    return { statusCode: response.statusCode, headers: response.headers, body: response.json<Answer["body"]>() };
  }

  /** The board as both kinds of page read it: the asking page's, and the
   *  older page's read with that page's own schema. */
  async function boards(eventId: string): Promise<{
    readonly asking: z.infer<typeof EventDayOpsBoardSchema>;
    readonly older: z.infer<typeof OlderPageBoardSchema>;
  }> {
    const asking = await send("GET", `/events/${eventId}/ops-board`, { asWritten: true });
    const older = await send("GET", `/events/${eventId}/ops-board`, { asWritten: false });
    expect({ asking: asking.statusCode, older: older.statusCode }).toEqual({ asking: 200, older: 200 });
    const read = OlderPageBoardSchema.safeParse(older.body.data);
    expect(read.success).toBe(true);
    if (!read.success) throw new Error("the older page refused the board");
    return { asking: EventDayOpsBoardSchema.parse(asking.body.data), older: read.data };
  }

  async function storedDetail(issueId: string): Promise<string | undefined> {
    const [row] = await db.select({ detail: schema.eventDayIssues.detail }).from(schema.eventDayIssues).where(eq(schema.eventDayIssues.id, issueId));
    return row?.detail;
  }

  async function storedStatus(issueId: string): Promise<string | undefined> {
    const [row] = await db.select({ status: schema.eventDayIssues.status }).from(schema.eventDayIssues).where(eq(schema.eventDayIssues.id, issueId));
    return row?.status;
  }

  async function statusLines(eventId: string): Promise<readonly string[]> {
    const rows = await db.select({ message: schema.opsStatusUpdates.message }).from(schema.opsStatusUpdates)
      .where(eq(schema.opsStatusUpdates.eventId, eventId)).orderBy(asc(schema.opsStatusUpdates.createdAt));
    return rows.map((row) => row.message);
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
    // The house envelope, as the API is served: a ZodError thrown by a route is a 400.
    registerErrorNormalizer(server);
    await server.register(eventDayEventRoutes, { db, prefix: "/events" });
    await server.register(eventDayOpsTaskRoutes, { db, prefix: "/ops-tasks" });
    await server.ready();
  }, 60000);

  afterAll(async () => {
    await server?.close();
    await lockPool?.end();
    await pool?.end();
  });

  describe("staff's own words, read", () => {
    it("serves an issue stored in staff's own words as written to a page that asks, its escalation note included, never reworded", async () => {
      const eventId = await newEvent();
      const issueId = await storedIssue(eventId, "Ramp", TURNED);

      const { asking } = await boards(eventId);

      expect(asking.issues.find((issue) => issue.id === issueId)?.detail).toBe(TURNED);
      expect(asking.escalationNotes).toContain(`Ramp: ${TURNED}`);
    });

    it("gives a page that does not ask the same words held together, which read as written and pass its rule, and changes nothing stored", async () => {
      const eventId = await newEvent();
      const turnedId = await storedIssue(eventId, "Ramp", TURNED);
      const wordsId = await storedIssue(eventId, "Stage drapes", WORDS);

      const { older } = await boards(eventId);

      expect(asRead(older.issues.find((issue) => issue.id === turnedId)?.detail ?? "")).toBe(TURNED);
      expect(asRead(older.issues.find((issue) => issue.id === wordsId)?.detail ?? "")).toBe(WORDS);
      expect(older.escalationNotes.map(asRead)).toEqual(expect.arrayContaining([`Ramp: ${TURNED}`, `Stage drapes: ${WORDS}`]));
      expect(JSON.stringify(older)).not.toMatch(/review required|requires appropriate|not legally certified/u);
      expect(await storedDetail(turnedId)).toBe(TURNED);
      expect(await storedDetail(wordsId)).toBe(WORDS);
    });

    it("keeps the board readable for both kinds of page after words the rewording could not clear, and answers a change to that issue as saved", async () => {
      const eventId = await newEvent();
      const issueId = await storedIssue(eventId, "Truss", UNCLEARED);

      const { asking, older } = await boards(eventId);
      expect(asking.issues.find((issue) => issue.id === issueId)?.detail).toBe(UNCLEARED);
      expect(asRead(older.issues.find((issue) => issue.id === issueId)?.detail ?? "")).toBe(UNCLEARED);

      // As the board sends an issue change: without asking for staff's words.
      const taken = await send("PATCH", `/events/${eventId}/issues/${issueId}`, { payload: { status: "in_progress", assignedTo: hallkeeperId }, asWritten: false });
      expect({ answer: taken.statusCode, stored: await storedStatus(issueId) }).toEqual({ answer: 200, stored: "in_progress" });
      expect(OlderPageIssueSchema.safeParse(taken.body.data).success).toBe(true);
      const changes = await send("GET", `/events/${eventId}/changes-since-last-handoff`, { asWritten: false });
      expect(changes.statusCode).toBe(200);
    });

    it("reads a completion note in staff's own words when a status is sent again under its key", async () => {
      const { taskId, eventId } = await newTask();
      await db.update(schema.opsTasks).set({ status: "blocked" }).where(eq(schema.opsTasks.id, taskId));
      await db.insert(schema.taskCompletionEvents).values({
        opsTaskId: taskId, eventId, actorUserId: hallkeeperId, fromStatus: "in_progress", toStatus: "blocked",
        idempotencyKey: `block-${taskId}`, note: "Drapes not fire approved yet; waiting on the supplier.",
      });

      const again = await send("PATCH", `/ops-tasks/${taskId}/status`, { payload: { status: "blocked", idempotencyKey: `block-${taskId}` }, asWritten: true });

      expect(again.statusCode).toBe(200);
      expect(OpsTaskSchema.parse(again.body.data).status).toBe("blocked");
    });

    // This second step: the inputs take them. This case asserted the refusal.
    it("takes staff's own words on the way in: a new issue, a change to it and a task's note, stored as written and read by both kinds of page", async () => {
      const eventId = await newEvent();
      const { taskId } = await newTask();

      const logged = await send("POST", `/events/${eventId}/issues`, { payload: { title: "Ramp", detail: TURNED, severity: "urgent" }, asWritten: true });
      expect(logged.statusCode).toBe(201);
      expect(EventDayIssueSchema.parse(logged.body.data).detail).toBe(TURNED);
      const issueId = EventDayIssueSchema.parse(logged.body.data).id;
      expect(await storedDetail(issueId)).toBe(TURNED);

      const { asking, older } = await boards(eventId);
      expect(asking.issues.find((issue) => issue.id === issueId)?.detail).toBe(TURNED);
      expect(asking.escalationNotes).toContain(`Ramp: ${TURNED}`);
      expect(asRead(older.issues.find((issue) => issue.id === issueId)?.detail ?? "")).toBe(TURNED);

      const changed = await send("PATCH", `/events/${eventId}/issues/${issueId}`, { payload: { detail: UNCLEARED }, asWritten: false });
      expect(changed.statusCode).toBe(200);
      expect(OlderPageIssueSchema.safeParse(changed.body.data).success).toBe(true);
      expect(await storedDetail(issueId)).toBe(UNCLEARED);
      await boards(eventId);

      const note = "Drapes not fire approved yet; waiting on the supplier.";
      const ticked = await send("PATCH", `/ops-tasks/${taskId}/status`, { payload: { status: "blocked", idempotencyKey: `block-${taskId}`, note }, asWritten: true });
      expect(ticked.statusCode).toBe(200);
      const [completion] = await db.select({ note: schema.taskCompletionEvents.note }).from(schema.taskCompletionEvents)
        .where(eq(schema.taskCompletionEvents.opsTaskId, taskId));
      expect(completion?.note).toBe(note);
    });
  });

  describe("a title in staff's own words", () => {
    it("goes through logging, a change and closing: as written on the board and in its note, held together in the status lines, for both kinds of page", async () => {
      const eventId = await newEvent();
      const logged = await send("POST", `/events/${eventId}/issues`, { payload: { title: TITLE, detail: "Use the main door.", severity: "urgent" }, asWritten: true });
      expect(logged.statusCode).toBe(201);
      const issueId = EventDayIssueSchema.parse(logged.body.data).id;

      const open = await boards(eventId);
      expect(open.asking.issues.find((issue) => issue.id === issueId)?.title).toBe(TITLE);
      expect(open.older.issues.find((issue) => issue.id === issueId)?.title).toBe(TITLE);
      expect(open.asking.escalationNotes).toContain(`${TITLE}: Use the main door.`);
      // The issue once, in its own words: the line written when it was logged is no second note.
      expect(open.older.escalationNotes.map(asRead)).toEqual([`${TITLE}: Use the main door.`]);

      const taken = await send("PATCH", `/events/${eventId}/issues/${issueId}`, { payload: { status: "in_progress", assignedTo: hallkeeperId }, asWritten: false });
      const closed = await send("PATCH", `/events/${eventId}/issues/${issueId}`, { payload: { status: "closed" }, asWritten: false });
      expect([taken.statusCode, closed.statusCode]).toEqual([200, 200]);
      expect(await storedStatus(issueId)).toBe("closed");

      const lines = await statusLines(eventId);
      expect(lines.map(asRead)).toEqual([
        `Issue logged: ${TITLE}.`,
        `Issue "${TITLE}" updated to in_progress.`,
        `Issue "${TITLE}" updated to closed.`,
      ]);
      // Stored held together: the API as it was before reads them with the rule.
      for (const line of lines) expect(EventDaySafeTextSchema.safeParse(line).success).toBe(true);
      const after = await boards(eventId);
      expect(after.asking.escalationNotes).toEqual([]);
      expect(after.older.escalationNotes).toEqual([]);
      expect(after.asking.statusUpdates.map((update) => asRead(update.message)).sort()).toEqual([...lines.map(asRead)].sort());
      expect(JSON.stringify(after)).not.toMatch(/review required|requires appropriate/u);
    });

    it("logs a title the rewording could not clear, and the report is taken", async () => {
      const eventId = await newEvent();

      const logged = await send("POST", `/events/${eventId}/issues`, { payload: { title: "Truss legally compliant safe load unknown", detail: "Keep clear.", severity: "urgent" }, asWritten: false });

      expect(logged.statusCode).toBe(201);
      expect((await statusLines(eventId)).map(asRead)).toEqual(["Issue logged: Truss legally compliant safe load unknown."]);
      await boards(eventId);
    });

    it("holds a task's title together in its status line when the task is blocked, and the tick is taken", async () => {
      const title = "Hang drapes, not fire approved, LEGALLY COMPLIANT SAFE rigging unknown";
      const { taskId, eventId } = await newTask(title);

      const ticked = await send("PATCH", `/ops-tasks/${taskId}/status`, { payload: { status: "blocked", idempotencyKey: `block-${taskId}` }, asWritten: true });

      expect(ticked.statusCode).toBe(200);
      const lines = await statusLines(eventId);
      expect(lines.map(asRead)).toEqual([`Task "${title}" moved from todo to blocked.`]);
      for (const line of lines) expect(EventDaySafeTextSchema.safeParse(line).success).toBe(true);
      const { asking, older } = await boards(eventId);
      expect(asking.escalationNotes.map(asRead)).toContain(`Task "${title}" moved from todo to blocked.`);
      expect(older.escalationNotes.map(asRead)).toContain(`Task "${title}" moved from todo to blocked.`);
    });
  });

  it("keeps a colleague's resolving when a change that names no status arrives while it is being saved", async () => {
    const eventId = await newEvent();
    const issueId = await storedIssue(eventId, "Ramp", "Keep clear.");
    const colleague = await lockPool.connect();
    let committed = false;
    try {
      await colleague.query("BEGIN");
      await colleague.query("SELECT id FROM event_day_issues WHERE id = $1 FOR UPDATE", [issueId]);
      const assigned = send("PATCH", `/events/${eventId}/issues/${issueId}`, { payload: { assignedTo: hallkeeperId }, asWritten: true });
      await lockWaiter();
      await colleague.query("UPDATE event_day_issues SET status = 'resolved', resolved_at = now() WHERE id = $1", [issueId]);
      await colleague.query("COMMIT");
      committed = true;

      const answer = await assigned;
      expect(answer.statusCode).toBe(200);
      const issue = EventDayIssueSchema.parse(answer.body.data);
      expect({ status: issue.status, assignedTo: issue.assignedTo, resolved: issue.resolvedAt !== null })
        .toEqual({ status: "resolved", assignedTo: hallkeeperId, resolved: true });
      expect(await storedStatus(issueId)).toBe("resolved");
    } finally {
      if (!committed) await colleague.query("ROLLBACK");
      colleague.release();
    }
  }, 60000);

  it("carries the newest status lines only, and still an escalation from before them", async () => {
    const eventId = await newEvent();
    const at = (second: number) => new Date(Date.UTC(2026, 11, 15, 18, 0, second));
    await db.insert(schema.opsStatusUpdates).values([
      { eventId, kind: "escalation" as const, message: "Task \"Ramp\" moved from todo to blocked.", createdBy: hallkeeperId, createdAt: at(0) },
      ...Array.from({ length: 130 }, (_, index) => ({
        eventId, kind: "setup" as const, message: `Task "Row ${String(index + 1)}" moved from todo to done.`, createdBy: hallkeeperId, createdAt: at(index + 1),
      })),
    ]);

    const { asking } = await boards(eventId);

    expect(asking.statusUpdates).toHaveLength(100);
    expect(asking.statusUpdates[0]?.message).toBe("Task \"Row 130\" moved from todo to done.");
    expect(asking.escalationNotes).toEqual(["Task \"Ramp\" moved from todo to blocked."]);
  });

  it("keeps the board readable for both kinds of page whatever the words: the rule's phrases thrown together at random", async () => {
    const eventId = await newEvent();
    const details = generatedWords(20261216, 12, 4000);
    const titles = generatedWords(1612, 12, 180);
    const stored: { readonly id: string; readonly detail: string }[] = [];
    for (const [index, detail] of details.entries()) stored.push({ id: await storedIssue(eventId, titles[index] ?? "Truss", detail), detail });
    const logged: string[] = [];
    for (const title of titles.slice(0, 6)) {
      const answer = await send("POST", `/events/${eventId}/issues`, { payload: { title, detail: "Keep clear.", severity: "urgent" }, asWritten: false });
      expect(answer.statusCode).toBe(201);
      logged.push(EventDayIssueSchema.parse(answer.body.data).id);
    }

    const { asking, older } = await boards(eventId);
    for (const { id, detail } of stored) {
      expect(asking.issues.find((issue) => issue.id === id)?.detail).toBe(detail);
      expect(asRead(older.issues.find((issue) => issue.id === id)?.detail ?? "")).toBe(detail);
    }
    expect(older.escalationNotes.map(asRead)).toEqual(asking.escalationNotes.map(asRead));
    for (const note of asking.escalationNotes) expect(note.length).toBeLessThanOrEqual(500);
    for (const id of [...logged, stored[0]?.id ?? ""]) {
      const closed = await send("PATCH", `/events/${eventId}/issues/${id}`, { payload: { status: "closed" }, asWritten: false });
      expect({ answer: closed.statusCode, stored: await storedStatus(id) }).toEqual({ answer: 200, stored: "closed" });
    }
    await boards(eventId);
  });

  it("says its answers depend on the staff-words header, and that the board is never kept", async () => {
    const eventId = await newEvent();
    const board = await send("GET", `/events/${eventId}/ops-board`, { asWritten: true });
    const logged = await send("POST", `/events/${eventId}/issues`, { payload: { title: "Lift", detail: "Use the north stair." }, asWritten: true });
    const issueId = EventDayIssueSchema.parse(logged.body.data).id;
    const changed = await send("PATCH", `/events/${eventId}/issues/${issueId}`, { payload: { status: "resolved" }, asWritten: false });

    for (const answer of [board, logged, changed]) {
      expect(String(answer.headers["vary"] ?? "").toLowerCase().split(",").map((name) => name.trim())).toContain(STAFF_WORDS_HEADER);
    }
    expect(board.headers["cache-control"]).toBe("private, no-store");
  });

  describe("a report sent again", () => {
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
});
