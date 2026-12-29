import { randomUUID } from "node:crypto";
import rateLimit from "@fastify/rate-limit";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { Pool, type PoolClient } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GANGWAY_REFUSALS, ReviewGangwaysSchema, SCOTTISH_GANGWAY_GUIDANCE, gangwayNotesToSend, type GangwayDecision, type GangwayReviewItem, type HallkeeperSheetV2, type ReviewGangways } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { configurationReviewRoutes } from "../routes/configuration-reviews.js";
import { hallkeeperDaySheetRoutes } from "../routes/hallkeeper-day-sheet.js";
import { hallkeeperSheetRoutes } from "../routes/hallkeeper-sheet.js";
import { eraseLockedPerson } from "../services/people-erasure.js";
import { pieceNotesHeld, removeLapsedPieceNotes } from "../services/piece-note-retention.js";
import { sheetFixtures, type House, type Person } from "./helpers/changed-sheet-db.js";
import { letInTo } from "./helpers/let-in.js";

// ---------------------------------------------------------------------------
// The tight gangways of a layout, decided by the venue before it is approved,
// on PostgreSQL (T-NNN).
//
// The planner's page records which places are under the guidance; the version
// that is sent freezes that list. Here a layout is sent through its own route,
// the venue decides through its route, and the approval is asked for before
// and after. Then every reader is opened: the desk, the planner, the setup
// sheet, its PDF and the day's print.
//
// Opt-in only, on the disposable platform database; never reads DATABASE_URL
// or .env. Every row has a fresh id, so the suite shares the database.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";
const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const url = new URL(target);
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1"
    || url.pathname !== "/venviewer_platform_test" || url.search || url.hash) {
    throw new Error("These tests require the disposable platform database");
  }
}

const email = vi.hoisted(() => vi.fn<(message: unknown, options: { readonly idempotencyKey?: string }) => void>());
vi.mock("../services/email.js", async (importOriginal) => ({ ...await importOriginal<typeof import("../services/email.js")>(), sendEmailAsync: email }));

/** A place under the guidance along a side of the room. The planner's list says "open"; what else it says is ignored. */
function tight(side: "zMin" | "zMax" | "xMin", table: number, widthM = 0.66, extra: Partial<GangwayReviewItem> = {}): GangwayReviewItem {
  const gangway = { zMin: "the window wall", zMax: "the door wall", xMin: "the fireplace wall" }[side];
  const from = { x: table, z: side === "zMin" ? -9 : 9 };
  return {
    id: `gangway:${side}:table-${String(table)}+wall:${side}`, widthM, guidance: SCOTTISH_GANGWAY_GUIDANCE, gangway,
    location: { kind: "segment", from, to: { x: from.x + 0.5, z: from.z } }, pieceIds: [`piece-${String(table)}`], sides: [gangway, `Table ${String(table)}'s chairs`], status: "open", ...extra,
  };
}
const WINDOW = [tight("zMin", 1, 0.7), tight("zMin", 2), tight("zMin", 3, 0.7)];
const DOOR = [tight("zMax", 4, 0.9)];

interface Answer { readonly status: number; readonly data: ReviewGangways | undefined; readonly error?: string; readonly code?: string; readonly details?: ReviewGangways; readonly replay: unknown; readonly currentStatus?: string }

describe.skipIf(target === undefined)("the tight gangways of a layout, decided before it is approved, on PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  let on: ReturnType<typeof sheetFixtures>;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target, max: 8, application_name: `gangways_${randomUUID()}` });
    expect((await pool.query<{ database: string }>("SELECT current_database() AS database")).rows[0]?.database).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(rateLimit, { max: 10_000, timeWindow: "1 minute" });
    await server.register(configurationReviewRoutes, { db, prefix: "/configurations" });
    await server.register(hallkeeperSheetRoutes, { db, prefix: "/hallkeeper" });
    await server.register(hallkeeperDaySheetRoutes, { db, prefix: "/hallkeeper" });
    await server.ready();
    on = sheetFixtures({ db, pool, server: () => server });
  }, 120_000);
  beforeEach(() => { email.mockClear(); });
  afterAll(async () => { await server?.close(); await pool?.end(); });

  interface Sent { readonly h: House; readonly configId: string; readonly eventId: string; readonly planner: Person; readonly staff: Person }

  /** A layout that a planner from outside the venue has sent, with this list; null for one that came without. */
  async function sent(items: readonly GangwayReviewItem[] | null = [...WINDOW, ...DOOR], begun = true): Promise<Sent> {
    const h = await on.house();
    const planner = await on.person(null, "planner", "Synthetic Planner");
    const staff = await on.person(h.venueId, "staff", "Synthetic Elaine");
    const eventId = await on.event(h);
    await on.book(h, eventId);
    const plan = await on.layout(h, [eventId], { userId: planner.id, metadata: items === null ? {} : { gangwayReview: { items } } });
    const made = { h, configId: plan.id, eventId, planner, staff };
    await move(made, planner, "submit");
    if (begun) await move(made, staff, "start-review");
    return made;
  }

  /** A move of the review that goes through. */
  async function move(s: Pick<Sent, "configId">, who: Person, action: string, payload: Record<string, unknown> = {}): Promise<void> {
    const response = await server.inject({ method: "POST", url: `/configurations/${s.configId}/review/${action}`, headers: who.headers, payload });
    expect(response.statusCode, `${action}: ${response.body}`).toBe(200);
  }

  async function answer(asked: Promise<LightMyRequestResponse>): Promise<Answer> {
    const response = await asked;
    return { status: response.statusCode, replay: response.headers["idempotency-replay"], ...response.json<Omit<Answer, "status" | "replay">>() };
  }
  const approve = (s: Sent, who: Person = s.staff): Promise<Answer> =>
    answer(server.inject({ method: "POST", url: `/configurations/${s.configId}/review/approve`, headers: who.headers, payload: {} }));
  const read = (s: Sent, who: Person = s.staff): Promise<Answer> =>
    answer(server.inject({ method: "GET", url: `/configurations/${s.configId}/review/gangways`, headers: who.headers }));
  async function listOf(s: Sent, who: Person = s.staff): Promise<ReviewGangways> {
    const { status, data } = await read(s, who);
    expect(status).toBe(200);
    return ReviewGangwaysSchema.parse(data);
  }

  interface Pressed { readonly who?: Person; readonly note?: string; readonly key?: string; readonly list?: ReviewGangways; readonly at?: string }
  /** One press on these places, as the page that read `list` makes it. */
  async function decide(s: Sent, decision: GangwayDecision, items: readonly Pick<GangwayReviewItem, "id">[], { who = s.staff, note, key = randomUUID(), list, at = s.configId }: Pressed = {}): Promise<Answer> {
    const shown = list ?? await listOf(s);
    return answer(server.inject({
      method: "POST", url: `/configurations/${at}/review/gangways`, headers: { ...who.headers, "idempotency-key": key },
      payload: { snapshotId: shown.snapshotId, decision, ...(note === undefined ? {} : { note }), places: items.map(({ id }) => ({ id, seen: shown.places.find((place) => place.id === id)?.decision?.id ?? null })) },
    }));
  }
  const decisionsOf = (list: ReviewGangways | undefined): Record<string, GangwayDecision | null> =>
    Object.fromEntries((list?.places ?? []).map((place) => [place.id, place.decision?.decision ?? null]));
  const held = async (configId: string): Promise<number> =>
    Number((await pool.query<{ n: string }>("SELECT count(*) AS n FROM gangway_decisions WHERE configuration_id = $1", [configId])).rows[0]?.n);
  /** The reviewer's message as it stands on the layout, and each one in the review's history. */
  const messages = async (configId: string): Promise<{ readonly onLayout: string | null | undefined; readonly inHistory: readonly (string | null)[] }> => ({
    onLayout: (await db.select({ note: schema.configurations.reviewNote }).from(schema.configurations).where(eq(schema.configurations.id, configId)))[0]?.note,
    inHistory: (await db.select({ note: schema.configurationReviewHistory.note }).from(schema.configurationReviewHistory)
      .where(and(eq(schema.configurationReviewHistory.configurationId, configId), isNotNull(schema.configurationReviewHistory.changedBy)))
      .orderBy(asc(schema.configurationReviewHistory.createdAt))).map(({ note }) => note),
  });
  const statusOf = async (configId: string): Promise<string | undefined> =>
    (await db.select({ status: schema.configurations.reviewStatus }).from(schema.configurations).where(eq(schema.configurations.id, configId)))[0]?.status;

  /** The planner changes the layout: everything stands a little elsewhere, and the page records this list. */
  async function redrawn(s: Sent, items: readonly GangwayReviewItem[]): Promise<void> {
    await pool.query("UPDATE placed_objects SET position_z = position_z + 0.01, coordinate_write_token = gen_random_uuid() WHERE configuration_id = $1", [s.configId]);
    await db.update(schema.configurations).set({ metadata: { gangwayReview: { items } } }).where(eq(schema.configurations.id, s.configId));
  }

  describe("the approval", () => {
    it("waits until every place is accepted, says what for, and until then changes nothing and emails nobody", async () => {
      const s = await sent();
      await vi.waitFor(() => { expect(email).toHaveBeenCalled(); });
      email.mockClear();

      const waiting = await approve(s);
      expect(waiting).toMatchObject({ status: 409, code: GANGWAY_REFUSALS.undecided, error: "The layout was not approved. 2 gangways still need a decision." });
      // The whole list comes with it, for a page that has not read it.
      expect(ReviewGangwaysSchema.parse(waiting.details)).toEqual(await listOf(s));

      expect(await decide(s, "denied", WINDOW, { note: "The service trolleys pass here" })).toMatchObject({ status: 201, replay: "false" });
      expect(await approve(s)).toMatchObject({ status: 409, code: GANGWAY_REFUSALS.undecided, error: "The layout was not approved. 1 gangway still needs a decision. Refused: the window wall." });
      await decide(s, "adjustment-requested", WINDOW, { note: "Bring table 2 in by a chair" });
      await decide(s, "approved", DOOR);
      expect(await approve(s)).toMatchObject({ status: 409, error: "The layout was not approved. A change is asked for: the window wall." });

      expect(await statusOf(s.configId)).toBe("under_review");
      const history = await db.select().from(schema.configurationReviewHistory).where(eq(schema.configurationReviewHistory.configurationId, s.configId));
      expect(history.map((row) => row.toStatus)).not.toContain("approved");
      expect((await db.select().from(schema.configurationSheetSnapshots).where(eq(schema.configurationSheetSnapshots.configurationId, s.configId))).map((row) => row.approvedAt)).toEqual([null]);
      expect(email).not.toHaveBeenCalled();

      await decide(s, "approved", WINDOW, { note: "An usher stands there" });
      expect(await approve(s)).toMatchObject({ status: 200 });
      expect(await statusOf(s.configId)).toBe("approved");
      // Every decision is on record, the ones that were changed among them.
      expect(await held(s.configId)).toBe(10);
    }, 60_000);

    it("is not given by a state that is written in the layout: whoever saves one can write that", async () => {
      const claimed = { status: "approved", reviewer: "The venue", decisionNote: "Agreed by telephone", decidedAt: "2099-01-01T09:00:00.000Z" } as const;
      const s = await sent([...WINDOW, ...DOOR].map((item) => ({ ...item, ...claimed })));
      expect(decisionsOf(await listOf(s))).toEqual(Object.fromEntries([...WINDOW, ...DOOR].map(({ id }) => [id, null])));
      expect(await approve(s)).toMatchObject({ status: 409, code: GANGWAY_REFUSALS.undecided });
      // Nor does the version as anybody reads it say so.
      const version = await server.inject({ method: "GET", url: `/configurations/${s.configId}/snapshot/latest`, headers: s.staff.headers });
      expect(version.statusCode, version.body).toBe(200);
      expect(version.body).not.toMatch(/Agreed by telephone|"status":"approved"/u);
      expect(version.body).toContain(WINDOW[0]?.id);
    }, 60_000);

    it.each<[what: string, items: readonly GangwayReviewItem[] | null, measured: boolean]>([
      ["that came without a list", null, false],
      ["that has no tight gangway", [], true],
    ])("goes through for a layout %s", async (_what, items, measured) => {
      const s = await sent(items);
      expect(await listOf(s)).toMatchObject({ measured, places: [] });
      expect(await approve(s)).toMatchObject({ status: 200 });
    }, 60_000);

    it("never goes past a refusal pressed in the same moment, whichever of the two holds the layout first", async () => {
      for (const first of ["the refusal", "the approval"] as const) {
        const s = await sent(DOOR);
        await decide(s, "approved", DOOR);
        const list = await listOf(s);
        // Somebody holds the layout, so that both wait for it, one behind the other.
        const holder = await pool.connect();
        try {
          await holder.query("BEGIN");
          await holder.query("SELECT id FROM configurations WHERE id = $1 FOR UPDATE", [s.configId]);
          const refuse = () => decide(s, "denied", DOOR, { note: "The fire officer said no", list });
          const [one, two] = first === "the refusal" ? [refuse, () => approve(s)] : [() => approve(s), refuse];
          const earlier = one();
          await waitingFor(holder, 1);
          const later = two();
          await waitingFor(holder, 2);
          await holder.query("COMMIT");
          const [refused, approved] = first === "the refusal" ? [await earlier, await later] : [await later, await earlier];
          if (first === "the refusal") {
            expect(refused.status).toBe(201);
            expect(approved).toMatchObject({ status: 409, code: GANGWAY_REFUSALS.undecided });
            expect(await statusOf(s.configId)).toBe("under_review");
          } else {
            expect(approved.status).toBe(200);
            // It says that the layout is approved: nothing was refused after all.
            expect(refused).toMatchObject({ status: 409, code: "INVALID_TRANSITION", currentStatus: "approved" });
            expect(await held(s.configId)).toBe(1);
          }
        } finally {
          await holder.query("ROLLBACK").catch(() => undefined);
          holder.release();
        }
      }
    }, 90_000);
  });

  /** Until this many of the suite's own connections wait behind the holder, directly or behind one another. */
  async function waitingFor(holder: PoolClient, many: number): Promise<void> {
    const pid = (await holder.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
    await expect.poll(async () => (await pool.query<{ n: number }>(
      `WITH RECURSIVE behind AS (
         SELECT pid FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))
         UNION SELECT a.pid FROM pg_stat_activity a JOIN behind b ON b.pid = ANY(pg_blocking_pids(a.pid)))
       SELECT count(*)::int AS n FROM behind`, [pid])).rows[0]?.n, { timeout: 15_000 }).toBe(many);
  }

  describe("a press", () => {
    it("decides every place of a gangway at once, with who and when, and a single one apart", async () => {
      const s = await sent();
      const made = await decide(s, "approved", WINDOW, { note: "  An usher\n stands there " });
      expect(ReviewGangwaysSchema.parse(made.data)).toEqual(await listOf(s));
      const list = await listOf(s);
      // Narrowest first.
      expect(list.places.map((place) => place.widthM)).toEqual([0.66, 0.7, 0.7, 0.9]);
      expect(list).toMatchObject({ version: 1, measured: true, mayDecide: true, withVenue: false });
      for (const place of list.places.filter(({ gangway }) => gangway === "the window wall")) {
        expect(place.decision).toMatchObject({ decision: "approved", note: "An usher stands there", by: "Synthetic Elaine", mine: true, version: 1, widthM: place.widthM, press: expect.any(String) as string });
      }
      expect(await decide(s, "adjustment-requested", WINDOW.slice(1, 2), { who: s.h.manager, note: "Bring it in by a chair" })).toMatchObject({ status: 201 });
      expect(decisionsOf(await listOf(s))).toEqual({ [WINDOW[0]?.id ?? ""]: "approved", [WINDOW[1]?.id ?? ""]: "adjustment-requested", [WINDOW[2]?.id ?? ""]: "approved", [DOOR[0]?.id ?? ""]: null });
      // Somebody else reads the same, and is not told that it was theirs, or which press it was.
      const theirs = (await listOf(s, s.h.manager)).places.find((place) => place.id === WINDOW[0]?.id)?.decision;
      expect(theirs).toMatchObject({ by: "Synthetic Elaine", mine: false });
      expect(theirs).not.toHaveProperty("press");
      expect(email.mock.calls.filter(([, { idempotencyKey }]) => idempotencyKey?.includes("gangway") === true)).toEqual([]);
    }, 60_000);

    it("sent again after a lost answer decides once and is answered as the first was", async () => {
      const s = await sent();
      const list = await listOf(s), key = randomUUID();
      const first = await decide(s, "denied", WINDOW, { note: "Too tight", key, list });
      expect(first).toMatchObject({ status: 201, replay: "false" });
      const again = await decide(s, "denied", WINDOW, { note: "Too tight", key: key.toUpperCase(), list });
      expect(again).toMatchObject({ status: 200, replay: "true", data: first.data });
      expect(await held(s.configId)).toBe(3);
      // Both at once, for a press whose first is still on its way.
      const both = randomUUID(), now = await listOf(s);
      const answers = await Promise.all([0, 1].map(() => decide(s, "approved", DOOR, { key: both, list: now })));
      expect(answers.map(({ status }) => status).sort()).toEqual([200, 201]);
      expect(await held(s.configId)).toBe(4);
    }, 60_000);

    it("whose key has decided something else decides nothing: another answer, another place, another layout, another person", async () => {
      const s = await sent(), key = randomUUID();
      const list = await listOf(s);
      await decide(s, "denied", DOOR, { note: "Too tight", key, list });
      const reused = { status: 409, code: GANGWAY_REFUSALS.keyReused };
      expect(await decide(s, "approved", DOOR, { key, list })).toMatchObject(reused);
      expect(await decide(s, "denied", DOOR, { key, list, note: "Another reason" })).toMatchObject(reused);
      expect(await decide(s, "denied", WINDOW, { key, list, note: "Too tight" })).toMatchObject(reused);
      expect(await decide(s, "denied", [...DOOR, ...WINDOW], { key, list, note: "Too tight" })).toMatchObject(reused);
      expect(await decide(s, "denied", DOOR, { key, list, note: "Too tight", who: s.h.manager })).toMatchObject(reused);
      const plan = await on.layout(s.h, [s.eventId], { userId: s.planner.id, metadata: { gangwayReview: { items: DOOR } } });
      await move({ configId: plan.id }, s.planner, "submit");
      const other = { ...s, configId: plan.id };
      expect(await decide(other, "denied", DOOR, { key, list: await listOf(other), note: "Too tight" })).toMatchObject(reused);
      expect([await held(s.configId), await held(plan.id)]).toEqual([1, 0]);
    }, 60_000);

    it("on a place that a colleague has decided meanwhile writes nothing, names them, and hands on what stands", async () => {
      const s = await sent();
      const read = await listOf(s);
      await decide(s, "denied", WINDOW.slice(0, 1), { who: s.h.manager, note: "Not here" });
      const late = await decide(s, "approved", WINDOW, { list: read });
      expect(late).toMatchObject({ status: 409, code: GANGWAY_REFUSALS.decidedSince, error: "Synthetic Ailsa decided on the window wall after this page read it. Nothing was saved now. Read it, then decide." });
      expect(ReviewGangwaysSchema.parse(late.details)).toEqual(await listOf(s));
      // None of the three, not only the one that was decided.
      expect(await held(s.configId)).toBe(1);
      expect(await decide(s, "approved", WINDOW, { list: late.details })).toMatchObject({ status: 201 });
    }, 60_000);

    it("decides nothing on a place that the version has not, on a version since replaced, or once the layout is not being looked at", async () => {
      const s = await sent();
      const first = await listOf(s);
      expect(await decide(s, "approved", [...WINDOW, tight("xMin", 9)])).toMatchObject({ status: 422, code: GANGWAY_REFUSALS.noSuchPlace });
      await move(s, s.staff, "request-changes", { note: "Bring table 2 in" });
      expect(await decide(s, "approved", WINDOW, { list: first })).toMatchObject({ status: 409, code: "INVALID_TRANSITION", currentStatus: "changes_requested" });
      await redrawn(s, WINDOW);
      await move(s, s.planner, "submit");
      expect(await decide(s, "approved", WINDOW, { list: first })).toMatchObject({ status: 409, code: "SNAPSHOT_CONFLICT", currentStatus: "submitted" });
      expect(await held(s.configId)).toBe(0);
      // Sent, and nobody has begun on it: it can be decided all the same.
      expect(await decide(s, "approved", WINDOW)).toMatchObject({ status: 201 });
      await move(s, s.staff, "start-review");
      expect(await approve(s)).toMatchObject({ status: 200 });
      const approved = await listOf(s);
      expect(approved.mayDecide).toBe(false);
      expect(await decide(s, "denied", WINDOW, { list: approved, note: "Too late" })).toMatchObject({ status: 409, currentStatus: "approved" });
      expect(await held(s.configId)).toBe(3);
    }, 60_000);

    it.each<[what: string, payload: Record<string, unknown>, key: string | null]>([
      ["without a key", {}, null],
      ["with a key that is none", {}, "again"],
      ["that refuses and does not say why", { decision: "denied" }, "uuid"],
      ["that asks for a change of nothing but space", { decision: "adjustment-requested", note: " \n " }, "uuid"],
      ["with a note over its length", { note: "n".repeat(501) }, "uuid"],
      ["on no place", { places: [] }, "uuid"],
      ["that names a place twice", { places: [{ id: "a", seen: null }, { id: "a", seen: null }] }, "uuid"],
      ["that says open", { decision: "open" }, "uuid"],
      ["with something nobody asked for", { by: "Somebody else" }, "uuid"],
    ])("%s is refused as it is", async (_what, payload, key) => {
      const s = await sent(DOOR, false);
      const list = await listOf(s);
      const response = await server.inject({
        method: "POST", url: `/configurations/${s.configId}/review/gangways`,
        headers: { ...s.staff.headers, ...(key === null ? {} : { "idempotency-key": key === "uuid" ? randomUUID() : key }) },
        payload: { snapshotId: list.snapshotId, decision: "approved", places: [{ id: DOOR[0]?.id, seen: null }], ...payload },
      });
      expect(response.statusCode, response.body).toBe(400);
      expect(response.json()).toMatchObject({ code: "VALIDATION_ERROR" });
      expect(await held(s.configId)).toBe(0);
    }, 60_000);
  });

  describe("who", () => {
    it("decides: the venue's staff, managers and administrators, and nobody else", async () => {
      const s = await sent();
      const elsewhere = await on.house();
      const admin = await on.person(s.h.venueId, "admin", "Synthetic Administrator");
      for (const who of [s.h.hallkeeper, s.planner, elsewhere.manager, elsewhere.hallkeeper, await on.person(s.h.venueId, "sales", "Synthetic Sales"), await on.person(s.h.venueId, "planner", "Synthetic House Planner")]) {
        expect(await decide(s, "approved", WINDOW, { who }), who.name).toMatchObject({ status: 403, code: "FORBIDDEN" });
      }
      expect(await answer(server.inject({ method: "POST", url: `/configurations/${s.configId}/review/gangways`, payload: {} }))).toMatchObject({ status: 401 });
      expect(await held(s.configId)).toBe(0);
      for (const who of [s.staff, s.h.manager, admin]) expect(await decide(s, "approved", WINDOW, { who }), who.name).toMatchObject({ status: 201 });
      expect(await answer(server.inject({ method: "GET", url: `/configurations/${randomUUID()}/review/gangways`, headers: s.staff.headers }))).toMatchObject({ status: 404 });
    }, 60_000);

    it("reads: another venue nothing, the floor the approved version alone, and the planner nothing of what is still being decided", async () => {
      const s = await sent();
      const elsewhere = await on.house();
      expect(await read(s, elsewhere.manager)).toMatchObject({ status: 403 });
      expect(await read(s, s.h.hallkeeper)).toMatchObject({ status: 404, code: "SNAPSHOT_NOT_FOUND" });
      await decide(s, "denied", WINDOW, { note: "The trolleys pass here" });
      await decide(s, "approved", DOOR);

      const asked = await listOf(s, s.planner);
      expect(asked).toMatchObject({ mayDecide: false, withVenue: true, version: 1 });
      expect(new Set(Object.values(decisionsOf(asked)))).toEqual(new Set([null]));

      // Sent back, they are told what, and not which colleague of the venue.
      await move(s, s.staff, "request-changes", { note: "Bring the window wall in" });
      const told = await listOf(s, s.planner);
      expect(told).toMatchObject({ mayDecide: false, withVenue: false });
      expect(told.places[0]?.decision).toMatchObject({ decision: "denied", note: "The trolleys pass here", by: null, mine: false });
      expect(JSON.stringify(told)).not.toContain("Elaine");

      // Sent again and approved, the floor reads that version's.
      await redrawn(s, WINDOW);
      await move(s, s.planner, "submit");
      await decide(s, "approved", WINDOW);
      await move(s, s.staff, "start-review");
      expect(await approve(s)).toMatchObject({ status: 200 });
      expect(await listOf(s, s.h.hallkeeper)).toMatchObject({ mayDecide: false, version: 2, places: [{ decision: { by: "Synthetic Elaine", mine: false } }, {}, {}] });
    }, 60_000);

    it("tells the planner nothing of a layout that they took back before the venue had answered it", async () => {
      const s = await sent(DOOR);
      await decide(s, "denied", DOOR, { note: "The trolleys pass here" });
      await move(s, s.planner, "withdraw");
      const taken = await listOf(s, s.planner);
      expect(taken).toMatchObject({ mayDecide: false, withVenue: true, places: [{ decision: null }] });
      // Its own people still read what they had decided.
      expect((await listOf(s)).places[0]?.decision).toMatchObject({ decision: "denied", note: "The trolleys pass here" });
    }, 60_000);

    it("reads which pieces stand either side of a place, for its mark on the plan", async () => {
      const s = await sent(DOOR, false);
      expect((await listOf(s)).places[0]?.pieceIds).toEqual(DOOR[0]?.pieceIds);
    }, 60_000);
  });

  describe("a layout that is sent again", () => {
    it("keeps the decision on a place that is as wide and stands where it stood, and asks about the others", async () => {
      const s = await sent([...WINDOW, ...DOOR, tight("xMin", 7, 0.8)]);
      await decide(s, "denied", WINDOW, { note: "Bring them in" });
      await decide(s, "approved", [...DOOR, tight("xMin", 7)]);
      await move(s, s.staff, "request-changes", { note: "Bring the window wall in" });
      // The window wall is wider now, the door wall is as it was within the measure's own tolerance, and the last has moved along.
      const moved = tight("xMin", 7, 0.8, { location: { kind: "segment", from: { x: 7, z: 5 }, to: { x: 7.5, z: 5 } } });
      await redrawn(s, [...WINDOW.map((item) => ({ ...item, widthM: 0.95 })), ...DOOR.map((item) => ({ ...item, widthM: 0.92 })), moved]);
      await move(s, s.planner, "submit");

      const list = await listOf(s);
      expect(list.version).toBe(2);
      expect(decisionsOf(list)).toEqual({ ...Object.fromEntries(WINDOW.map(({ id }) => [id, null])), [moved.id]: null, [DOOR[0]?.id ?? ""]: "approved" });
      expect(list.places.find(({ id }) => id === DOOR[0]?.id)).toMatchObject({ widthM: 0.92, decision: { version: 1, widthM: 0.9 } });
      await move(s, s.staff, "start-review");
      expect(await approve(s)).toMatchObject({ status: 409, error: "The layout was not approved. 2 gangways still need a decision." });
      expect(await decide(s, "approved", [...WINDOW, moved])).toMatchObject({ status: 201 });
      expect(await approve(s)).toMatchObject({ status: 200 });
    }, 60_000);
  });

  describe("the setup sheet", () => {
    const standing = (sheet: HallkeeperSheetV2) => sheet.gangwayReview?.items.map(({ id, status, reviewer, decisionNote }) => ({ id, status, reviewer, decisionNote }));

    it("says who accepted what, on the page, its PDF and the day's print, and the approved version stays byte for byte as it was", async () => {
      const s = await sent([...WINDOW, ...DOOR]);
      await decide(s, "approved", WINDOW, { note: "An usher stands there" });
      await decide(s, "approved", DOOR, { who: s.h.manager });
      // Until it is approved nobody's sheet says that a place was accepted: that can still change.
      const before = await on.open(s.h.manager, s.configId, s.eventId);
      expect(before.gangwayReview?.items.map(({ status }) => status)).toEqual(["open", "open", "open", "open"]);
      expect(await approve(s)).toMatchObject({ status: 200 });
      const frozen = await on.stored(s.configId);

      const sheet = await on.open(s.h.hallkeeper, s.configId, s.eventId);
      expect(standing(sheet)).toEqual([
        ...WINDOW.map(({ id }) => ({ id, status: "approved", reviewer: "Synthetic Elaine", decisionNote: "An usher stands there" })),
        ...DOOR.map(({ id }) => ({ id, status: "approved", reviewer: "Synthetic Ailsa", decisionNote: undefined })),
      ]);
      for (const paper of [await on.printed(s.h.hallkeeper, s.configId, s.eventId), await on.printedDay(s.h.hallkeeper, s.h.venueId)]) {
        expect(paper).toMatch(/Tight gangways/iu);
        // A place with a note has a line of its own, and every line says which table it is about.
        for (const { widthM, sides } of WINDOW) {
          expect(paper).toMatch(new RegExp(`The window wall: ${widthM.toFixed(2).replace(".", "\\.")} m, between the window wall and ${sides[1] ?? ""} Accepted by Synthetic Elaine, \\d{1,2} \\w{3} \\d{2}:\\d{2}\\. An usher stands there`, "u"));
        }
        expect(paper).toMatch(/The door wall: 0\.90 m, between the door wall and Table 4's chairs Accepted by Synthetic Ailsa, \d{1,2} \w{3} \d{2}:\d{2}\./u);
        expect(paper).toContain(`Under the 1.1 m of the guidance: ${SCOTTISH_GANGWAY_GUIDANCE.source}.`);
      }
      // Its planner, let in to the event, reads that the venue accepted it, and no colleague's name.
      await letInTo(db, s.eventId, s.planner.id);
      const theirs = await on.open(s.planner, s.configId, s.eventId);
      expect(standing(theirs)?.[0]).toEqual({ id: WINDOW[0]?.id, status: "approved", reviewer: undefined, decisionNote: "An usher stands there" });
      const paper = await on.printed(s.planner, s.configId, s.eventId);
      expect(paper).toMatch(/Accepted by the venue, \d{1,2} \w{3} \d{2}:\d{2}\./u);
      // The line over the sheet names who approved the layout, for them as for everybody; who accepted a gangway stands nowhere.
      expect(paper).not.toMatch(/Accepted by (?!the venue)|Ailsa/u);
      expect(await on.stored(s.configId)).toBe(frozen);
    }, 90_000);

    it("says which width and which version somebody accepted where the place has changed a little since", async () => {
      const s = await sent([...WINDOW, ...DOOR]);
      await decide(s, "approved", DOOR);
      await move(s, s.staff, "request-changes", { note: "Bring the window wall in" });
      await redrawn(s, DOOR.map((item) => ({ ...item, widthM: 0.86 })));
      await move(s, s.planner, "submit");
      await move(s, s.staff, "start-review");
      expect(await approve(s)).toMatchObject({ status: 200 });
      expect((await on.open(s.h.hallkeeper, s.configId, s.eventId)).gangwayReview?.items).toMatchObject([{ widthM: 0.86, decidedWidthM: 0.9, decidedOnVersion: 1 }]);
      for (const paper of [await on.printed(s.h.hallkeeper, s.configId, s.eventId), await on.printedDay(s.h.hallkeeper, s.h.venueId)]) {
        expect(paper).toMatch(/The door wall: 0\.86 m, between the door wall and Table 4's chairs Accepted at 0\.90 m by Synthetic Elaine, \d{1,2} \w{3} \d{2}:\d{2}, on version 1\./u);
      }
    }, 90_000);

    it("says nothing of gangways where there is none or no list came, and that no decision was made where the layout was approved before there were any", async () => {
      for (const items of [null, []]) {
        const s = await sent(items);
        await approve(s);
        expect(await on.printed(s.h.hallkeeper, s.configId, s.eventId)).not.toMatch(/gangway/iu);
      }
      // Approved as the release before this one approves: its gangways are nobody's decision.
      const s = await sent(DOOR);
      const [version] = await db.select({ id: schema.configurationSheetSnapshots.id }).from(schema.configurationSheetSnapshots).where(eq(schema.configurationSheetSnapshots.configurationId, s.configId));
      const at = new Date();
      await pool.query("UPDATE configuration_sheet_snapshots SET approved_at = $3, approved_by = $2 WHERE id = $1", [version?.id, s.staff.id, at]);
      await pool.query("UPDATE configurations SET review_status = 'approved', approved_at = $3, approved_by = $2 WHERE id = $1", [s.configId, s.staff.id, at]);
      expect(await on.printed(s.h.hallkeeper, s.configId, s.eventId)).toContain("The layout was approved without a decision on it.");
    }, 90_000);
  });

  describe("what is kept of a note", () => {
    it("loses the name of a person who is erased, and keeps the decision and who made it", async () => {
      const s = await sent();
      const [person] = await db.insert(schema.contacts).values({ venueId: s.h.venueId, name: "Morag Erasable" }).returning();
      if (person === undefined) throw new Error("no person");
      await decide(s, "denied", WINDOW, { note: "Morag Erasable comes this way in her chair" });
      await decide(s, "adjustment-requested", DOOR, { note: "MORAG ERASABLE sits by the door" });
      expect(await db.transaction((tx) => eraseLockedPerson(tx, person, { actorUserId: s.h.manager.id, now: new Date() }))).toMatchObject({ ok: true });
      const list = await listOf(s);
      expect(list.places.map(({ decision }) => [decision?.decision, decision?.note, decision?.by])).toEqual([
        ...WINDOW.map(() => ["denied", "Erased comes this way in her chair", "Synthetic Elaine"]), ["adjustment-requested", null, "Synthetic Elaine"],
      ]);
      const { rows } = await pool.query<{ row: string; removed: boolean }>("SELECT d::text AS row, words_removed_at IS NOT NULL AS removed FROM gangway_decisions d WHERE configuration_id = $1", [s.configId]);
      expect(rows.map(({ row }) => row).join("\n")).not.toMatch(/morag|erasable/iu);
      expect(rows.every(({ removed }) => removed)).toBe(true);
      // Without its words it still stands in the way.
      expect(await approve(s)).toMatchObject({ status: 409, code: GANGWAY_REFUSALS.undecided });
    }, 60_000);

    it("loses that name in the message that went to the planner too, on the layout and in its history", async () => {
      const s = await sent(DOOR);
      const [person] = await db.insert(schema.contacts).values({ venueId: s.h.venueId, name: "Morag Erasable" }).returning();
      if (person === undefined) throw new Error("no person");
      await decide(s, "denied", DOOR, { note: "Morag Erasable comes this way in her chair" });
      const { words } = gangwayNotesToSend((await listOf(s)).places, 2000);
      await move(s, s.staff, "request-changes", { note: words });
      expect(await messages(s.configId)).toEqual({ onLayout: words, inHistory: [null, null, words] });
      const erase = () => db.transaction((tx) => eraseLockedPerson(tx, person, { actorUserId: s.h.manager.id, now: new Date() }));
      expect(await erase()).toMatchObject({ ok: true });
      const reworded = words.replace("Morag Erasable", "Erased");
      expect(await messages(s.configId)).toEqual({ onLayout: reworded, inHistory: [null, null, reworded] });

      // Named in other letters than they are on record, the words go whole, as a decision's do.
      const [again] = await db.insert(schema.contacts).values({ venueId: s.h.venueId, name: "Morag Erasable" }).returning();
      if (again === undefined) throw new Error("no person");
      await redrawn(s, DOOR);
      await move(s, s.planner, "submit");
      await move(s, s.staff, "start-review");
      await move(s, s.staff, "reject", { note: "MORAG ERASABLE cannot pass there" });
      expect(await db.transaction((tx) => eraseLockedPerson(tx, again, { actorUserId: s.h.manager.id, now: new Date() }))).toMatchObject({ ok: true });
      expect(await messages(s.configId)).toEqual({ onLayout: null, inHistory: [null, null, reworded, null, null, null] });
    }, 60_000);

    it("goes from that message as well, months after the event, and leaves the reviewer's own words there", async () => {
      const s = await sent([...WINDOW, ...DOOR]);
      await decide(s, "denied", DOOR, { note: "The wheelchair goes round by the stage" });
      await decide(s, "adjustment-requested", WINDOW, { note: "Bring them in" });
      const { words } = gangwayNotesToSend((await listOf(s)).places, 2000);
      await move(s, s.staff, "request-changes", { note: `Nearly there.\n${words}` });
      expect(await removeLapsedPieceNotes(db, [s.configId], true)).toMatchObject({ gangways: 4, failed: 0 });
      expect((await messages(s.configId)).onLayout).toContain("The wheelchair goes round by the stage");
      expect(await removeLapsedPieceNotes(db, [s.configId], false)).toMatchObject({ gangways: 4, failed: 0 });
      const left = "Nearly there.\nBetween the window wall and the chairs of Table 2, Table 1 and Table 3 (the narrowest 0.66 m)\nBetween the door wall and Table 4's chairs (0.90 m)";
      expect(await messages(s.configId)).toEqual({ onLayout: left, inHistory: [null, null, left] });
    }, 60_000);

    it("goes with the plan's own notes, months after the event, and counts as no removal from the plan", async () => {
      const s = await sent(DOOR);
      await decide(s, "approved", DOOR, { note: "The wheelchair goes round by the stage" });
      await approve(s);
      // The tables' own notes first, so that what follows is of the gangways alone.
      const holds = async (): Promise<number> => (await db.select({ id: schema.configurations.id }).from(schema.configurations).where(and(eq(schema.configurations.id, s.configId), pieceNotesHeld(schema.configurations.id)))).length;
      expect(await removeLapsedPieceNotes(db, [s.configId], true)).toMatchObject({ gangways: 1, failed: 0 });
      expect((await listOf(s)).places[0]?.decision?.note).toBe("The wheelchair goes round by the stage");
      expect(await removeLapsedPieceNotes(db, [s.configId], false)).toMatchObject({ layouts: 1, gangways: 1, failed: 0 });
      expect((await listOf(s)).places[0]?.decision).toMatchObject({ decision: "approved", note: null, by: "Synthetic Elaine" });
      expect(await holds()).toBe(0);
      expect(await removeLapsedPieceNotes(db, [s.configId], false)).toMatchObject({ layouts: 0, gangways: 0 });

      const other = await sent(DOOR);
      await removeLapsedPieceNotes(db, [other.configId], false);
      const plan = async () => (await pool.query<Record<string, unknown>>("SELECT removals, notes_removed_at, revision, updated_at FROM configurations WHERE id = $1", [other.configId])).rows;
      const before = await plan();
      await decide(other, "approved", DOOR, { note: "The wheelchair goes round by the stage" });
      expect(await removeLapsedPieceNotes(db, [other.configId], false)).toMatchObject({ layouts: 1, pieces: 0, gangways: 1 });
      expect(await plan()).toEqual(before);
    }, 60_000);
  });
});
