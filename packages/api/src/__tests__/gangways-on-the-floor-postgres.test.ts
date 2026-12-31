import { randomUUID } from "node:crypto";
import rateLimit from "@fastify/rate-limit";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import Fastify, { type FastifyInstance } from "fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  GANGWAYS_WAITING_MAX, GANGWAY_REFUSALS, GangwaysPlanSchema, GangwaysWaitingSchema, ReviewGangwaysSchema, SCOTTISH_GANGWAY_GUIDANCE,
  type GangwayDecision, type GangwayReviewItem, type GangwaysPlan, type GangwaysWaiting, type ReviewGangways,
} from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { configurationReviewRoutes } from "../routes/configuration-reviews.js";
import { hallkeeperDaySheetRoutes } from "../routes/hallkeeper-day-sheet.js";
import { hallkeeperSheetRoutes } from "../routes/hallkeeper-sheet.js";
import { FRIDAY, SATURDAY, sheetFixtures, type House, type Person } from "./helpers/changed-sheet-db.js";
import { letInTo } from "./helpers/let-in.js";

// ---------------------------------------------------------------------------
// The tight gangways of a layout, decided by a hallkeeper of the venue, on
// PostgreSQL.
//
// Whoever reviews a layout decides on them, and so does the hallkeeper who
// sets the room. Here a layout is sent through its own route and a hallkeeper
// is asked for everything the review has: what they may do is one thing, and
// what they are given to do it with names nothing else of the layout. How a
// decision is made and kept is gangway-decisions-postgres.test.ts.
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

const email = vi.hoisted(() => vi.fn<(message: unknown) => void>());
/** The emails to the office about a layout that was sent leave after the answer to the planner, and may come while a decision is made. */
const emailsOfDeciding = (): readonly unknown[] => email.mock.calls.map(([message]) => message).filter((message) => !JSON.stringify(message).includes("submitted a layout for approval"));
vi.mock("../services/email.js", async (importOriginal) => ({ ...await importOriginal<typeof import("../services/email.js")>(), sendEmailAsync: email }));

/** A place under the guidance along a side of the room. */
function tight(side: "zMin" | "zMax" | "xMin", table: number, widthM: number): GangwayReviewItem {
  const gangway = { zMin: "the window wall", zMax: "the door wall", xMin: "the fireplace wall" }[side];
  const from = { x: table, z: side === "zMin" ? -9 : 9 };
  return {
    id: `gangway:${side}:table-${String(table)}+wall:${side}`, widthM, guidance: SCOTTISH_GANGWAY_GUIDANCE, gangway,
    location: { kind: "segment", from, to: { x: from.x + 0.5, z: from.z } }, pieceIds: [`piece-${String(table)}`], sides: [gangway, `Table ${String(table)}'s chairs`], status: "open",
  };
}
const WINDOW = [tight("zMin", 1, 0.7), tight("zMin", 2, 0.66), tight("zMin", 3, 0.7)];
const DOOR = [tight("zMax", 4, 0.9)];

/** What a planner and a client wrote, each in the place it is kept. None of it is a hallkeeper's before the layout is approved. */
const PRIVATE = {
  allergy: "Table 3 has a nut allergy",
  access: "A guest at table 4 uses a wheelchair",
  loadIn: "The band parks in the yard",
  special: "The speeches are a surprise",
  contact: "Synthetic Contact",
  phone: "07700 900123",
  contactEmail: "contact@example.test",
  onPiece: "Seat the sponsor here",
  onChair: "Synthetic Brown, wheelchair",
  onEvent: "The client pays late",
  onBooking: "Ask about the deposit",
  client: "Synthetic Client Surname",
  guest: "Synthetic Guest",
  enquiry: "We would love the big room",
  enquiryPhone: "07700 900456",
  withLayout: "Please be kind about the numbers",
} as const;
const IN_THE_VERSION = ["allergy", "access", "loadIn", "special", "contact", "phone", "contactEmail", "onPiece", "onChair"] as const;

interface Answer<T> { readonly status: number; readonly data?: T; readonly error?: string; readonly code?: string; readonly details?: ReviewGangways; readonly body: string; readonly cache: unknown }

describe.skipIf(target === undefined)("the tight gangways that a hallkeeper decides, on PostgreSQL", () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  let on: ReturnType<typeof sheetFixtures>;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit target required");
    pool = new Pool({ connectionString: target, max: 8, application_name: `gangways_floor_${randomUUID()}` });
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
  afterAll(async () => { await server?.close(); await pool?.end(); });

  interface Sent { readonly h: House; readonly configId: string; readonly eventId: string; readonly planner: Person; readonly staff: Person }
  interface Made {
    readonly h?: House;
    readonly items?: readonly GangwayReviewItem[] | null;
    /** Whether a colleague has begun the review. */
    readonly begun?: boolean;
    /** The day the room is booked for; null for an event without a booking. */
    readonly day?: string | null;
    readonly name?: string;
    readonly booking?: Partial<typeof schema.bookings.$inferInsert>;
    readonly event?: Partial<typeof schema.events.$inferInsert>;
    readonly instructions?: Record<string, unknown>;
    readonly note?: string;
  }

  /** A layout that a planner from outside the venue has sent, with this list; null for one that came without. */
  async function sent({ h: given, items = [...WINDOW, ...DOOR], begun = true, day = FRIDAY, name, booking = {}, event = {}, instructions, note }: Made = {}): Promise<Sent> {
    const h = given ?? await on.house();
    const planner = await on.person(null, "planner", "Synthetic Planner");
    const staff = await on.person(h.venueId, "staff", "Synthetic Elaine");
    const eventId = await on.event(h, event);
    if (day !== null) await on.book(h, eventId, day, booking);
    const metadata = { ...(items === null ? {} : { gangwayReview: { items } }), ...(instructions === undefined ? {} : { instructions }) };
    const plan = await on.layout(h, [eventId], { userId: planner.id, metadata, ...(name === undefined ? {} : { name }) });
    const made = { h, configId: plan.id, eventId, planner, staff };
    await move(made, planner, "submit", note === undefined ? {} : { note });
    if (begun) await move(made, staff, "start-review");
    return made;
  }

  async function ask<T>(who: Person | null, method: "GET" | "POST", url: string, payload?: Record<string, unknown>, headers: Record<string, string> = {}): Promise<Answer<T>> {
    const response = await server.inject({ method, url: `/configurations${url}`, headers: { ...who?.headers, ...headers }, ...(payload === undefined ? {} : { payload }) });
    return { status: response.statusCode, body: response.body, cache: response.headers["cache-control"], ...response.json<Omit<Answer<T>, "status" | "body" | "cache">>() };
  }
  /** A move of the review that goes through. */
  async function move(s: Pick<Sent, "configId">, who: Person, action: string, payload: Record<string, unknown> = {}): Promise<void> {
    const { status, body } = await ask(who, "POST", `/${s.configId}/review/${action}`, payload);
    expect(status, `${action}: ${body}`).toBe(200);
  }
  const read = (s: Sent, who: Person): Promise<Answer<ReviewGangways>> => ask(who, "GET", `/${s.configId}/review/gangways`);
  const readPlan = (s: Pick<Sent, "configId">, who: Person | null): Promise<Answer<GangwaysPlan>> => ask(who, "GET", `/${s.configId}/review/gangways/plan`);
  const readWaiting = (who: Person | null): Promise<Answer<GangwaysWaiting>> => ask(who, "GET", "/reviews/gangways-waiting");
  async function listOf(s: Sent, who: Person): Promise<ReviewGangways> {
    const { status, data, body } = await read(s, who);
    expect(status, body).toBe(200);
    return ReviewGangwaysSchema.parse(data);
  }
  async function planOf(s: Pick<Sent, "configId">, who: Person): Promise<GangwaysPlan> {
    const { status, data, body } = await readPlan(s, who);
    expect(status, body).toBe(200);
    return GangwaysPlanSchema.strict().parse(data);
  }
  async function waitingFor(who: Person): Promise<GangwaysWaiting> {
    const { status, data, body } = await readWaiting(who);
    expect(status, body).toBe(200);
    return GangwaysWaitingSchema.strict().parse(data);
  }

  interface Pressed { readonly note?: string; readonly key?: string; readonly list?: ReviewGangways }
  /** One press on these places, as the page that read `list` makes it. */
  async function decide(s: Sent, who: Person, decision: GangwayDecision, items: readonly Pick<GangwayReviewItem, "id">[], { note, key = randomUUID(), list }: Pressed = {}): Promise<Answer<ReviewGangways>> {
    const shown = list ?? await listOf(s, s.staff);
    return ask(who, "POST", `/${s.configId}/review/gangways`, {
      snapshotId: shown.snapshotId, decision, ...(note === undefined ? {} : { note }),
      places: items.map(({ id }) => ({ id, seen: shown.places.find((place) => place.id === id)?.decision?.id ?? null })),
    }, { "idempotency-key": key });
  }
  const held = async (configId: string): Promise<number> =>
    Number((await pool.query<{ n: string }>("SELECT count(*) AS n FROM gangway_decisions WHERE configuration_id = $1", [configId])).rows[0]?.n);
  const statusOf = async (configId: string): Promise<string | undefined> =>
    (await db.select({ status: schema.configurations.reviewStatus }).from(schema.configurations).where(eq(schema.configurations.id, configId)))[0]?.status;
  /** The planner changes the layout: everything stands a little elsewhere, and the page records this list. */
  async function redrawn(s: Sent, items: readonly GangwayReviewItem[] | null): Promise<void> {
    await pool.query("UPDATE placed_objects SET position_z = position_z + 0.01, coordinate_write_token = gen_random_uuid() WHERE configuration_id = $1", [s.configId]);
    await db.update(schema.configurations).set({ metadata: items === null ? {} : { gangwayReview: { items } } }).where(eq(schema.configurations.id, s.configId));
  }
  /** The same account as it reads once somebody has changed it. */
  const nowA = (person: Person, account: { readonly role: string; readonly venueId: string | null; readonly platformRole?: string }): Person =>
    ({ ...person, headers: { authorization: `Bearer ${JSON.stringify({ id: person.id, email: `${person.id}@venue.test`, name: person.name, platformRole: "none", ...account })}` } });

  describe("who", () => {
    it("decides: a hallkeeper of the venue too, before a review has begun and after, with their name on it for the office", async () => {
      const s = await sent({ begun: false });
      const graham = s.h.hallkeeper;
      email.mockClear();
      expect(await decide(s, graham, "approved", WINDOW)).toMatchObject({ status: 201, data: { mayDecide: true, places: [{}, {}, {}, { decision: null }] } });
      await move(s, s.staff, "start-review");
      expect(await decide(s, graham, "denied", DOOR, { note: "The  trolleys\npass here" })).toMatchObject({ status: 201 });

      const [theirs, office] = [await listOf(s, graham), await listOf(s, s.staff)];
      expect(theirs.places.map((place) => place.decision?.mine)).toEqual([true, true, true, true]);
      expect(office.places.map((place) => [place.decision?.by, place.decision?.mine])).toEqual(Array(4).fill(["Synthetic Graham", false]));
      expect(office.places.at(-1)?.decision).toMatchObject({ decision: "denied", note: "The trolleys pass here" });
      expect(emailsOfDeciding()).toEqual([]);
      // The office approves what they accepted, and is held by what they refused.
      expect(await ask(s.staff, "POST", `/${s.configId}/review/approve`, {})).toMatchObject({ status: 409, code: GANGWAY_REFUSALS.undecided });
      expect(await decide(s, graham, "approved", DOOR)).toMatchObject({ status: 201 });
      expect(await ask(s.staff, "POST", `/${s.configId}/review/approve`, {})).toMatchObject({ status: 200 });
    }, 60_000);

    it("decides nothing: a hallkeeper of another venue, of none, or one who is no longer on the team, whatever the platform calls them", async () => {
      const s = await sent();
      const elsewhere = await on.house();
      const graham = s.h.hallkeeper;
      const list = await listOf(s, graham);
      const refused = [
        elsewhere.hallkeeper,
        nowA(elsewhere.hallkeeper, { role: "hallkeeper", venueId: elsewhere.venueId, platformRole: "admin" }),
        nowA(graham, { role: "hallkeeper", venueId: null }),
        nowA(graham, { role: "hallkeeper", venueId: null, platformRole: "admin" }),
        nowA(graham, { role: "planner", venueId: null }),
        nowA(graham, { role: "sales", venueId: s.h.venueId }),
        s.planner,
      ];
      for (const [index, who] of refused.entries()) {
        const which = `${String(index)}: ${who.headers.authorization}`;
        expect(await decide(s, who, "approved", WINDOW, { list }), which).toMatchObject({ status: 403, code: "FORBIDDEN" });
        expect(await readPlan(s, who), which).toMatchObject({ status: 403, code: "FORBIDDEN" });
      }
      expect(await held(s.configId)).toBe(0);
      expect(await readPlan(s, null)).toMatchObject({ status: 401 });
      // An administrator of the platform without a venue decides as before.
      const platform = nowA(await on.person(null, "admin", "Synthetic Platform"), { role: "admin", venueId: null, platformRole: "admin" });
      expect(await decide(s, platform, "approved", WINDOW, { list })).toMatchObject({ status: 201 });
      expect(await readPlan(s, platform)).toMatchObject({ status: 200 });
      expect(await ask(graham, "GET", `/${randomUUID()}/review/gangways/plan`)).toMatchObject({ status: 404 });
    }, 60_000);

    it.each<[what: string, begun: boolean, asked: { readonly method: "GET" | "POST"; readonly url: (configId: string) => string; readonly payload?: Record<string, unknown> }, answer: { readonly status: number; readonly code: string }]>([
      ["beginning a review", false, { method: "POST", url: (id) => `/${id}/review/start-review`, payload: {} }, { status: 409, code: "INVALID_TRANSITION" }],
      ["approving", true, { method: "POST", url: (id) => `/${id}/review/approve`, payload: {} }, { status: 409, code: "INVALID_TRANSITION" }],
      ["sending back for changes", true, { method: "POST", url: (id) => `/${id}/review/request-changes`, payload: { note: "Bring it in" } }, { status: 409, code: "INVALID_TRANSITION" }],
      ["rejecting", true, { method: "POST", url: (id) => `/${id}/review/reject`, payload: { note: "Bring it in" } }, { status: 409, code: "INVALID_TRANSITION" }],
      ["taking a layout back", true, { method: "POST", url: (id) => `/${id}/review/withdraw`, payload: {} }, { status: 409, code: "INVALID_TRANSITION" }],
      ["closing it", true, { method: "POST", url: (id) => `/${id}/review/archive`, payload: {} }, { status: 409, code: "INVALID_TRANSITION" }],
      ["the list of reviews", true, { method: "GET", url: () => "/reviews/pending" }, { status: 403, code: "FORBIDDEN" }],
      ["the version that waits, with its hours and its notes", true, { method: "GET", url: (id) => `/${id}/snapshot/latest` }, { status: 404, code: "SNAPSHOT_NOT_FOUND" }],
    ])("leaves %s to the office", async (_what, begun, asked, answer) => {
      const s = await sent({ begun, items: DOOR });
      await decide(s, s.h.hallkeeper, "approved", DOOR);
      const before = await statusOf(s.configId);
      expect(await ask(s.h.hallkeeper, asked.method, asked.url(s.configId), asked.payload)).toMatchObject(answer);
      expect(await statusOf(s.configId)).toBe(before);
    }, 60_000);

    it("is told by nobody's page that a move of the review is theirs", async () => {
      const s = await sent();
      expect((await ask<{ availableTransitions: unknown }>(s.h.hallkeeper, "GET", `/${s.configId}/review/available-transitions`)).data?.availableTransitions).toEqual([]);
    }, 60_000);

    it("decides once when the office decides the same place in the same moment, and the other is told who did", async () => {
      const s = await sent({ items: DOOR });
      const list = await listOf(s, s.staff);
      const both = await Promise.all([decide(s, s.h.hallkeeper, "denied", DOOR, { list, note: "The trolleys pass here" }), decide(s, s.staff, "approved", DOOR, { list })]);
      expect(both.map(({ status }) => status).sort()).toEqual([201, 409]);
      const [hallkeeper] = both, second = both.find(({ status }) => status === 409);
      const first = hallkeeper.status === 201 ? "Synthetic Graham" : "Synthetic Elaine";
      expect(second).toMatchObject({ code: GANGWAY_REFUSALS.decidedSince, error: `${first} decided on the door wall after this page read it. Nothing was saved now. Read it, then decide.` });
      expect(await held(s.configId)).toBe(1);
    }, 60_000);

    it("decides once for a press that is sent again after its answer was lost", async () => {
      const s = await sent();
      const list = await listOf(s, s.h.hallkeeper), key = randomUUID();
      expect(await decide(s, s.h.hallkeeper, "approved", WINDOW, { list, key })).toMatchObject({ status: 201 });
      expect(await decide(s, s.h.hallkeeper, "approved", WINDOW, { list, key })).toMatchObject({ status: 200 });
      expect(await held(s.configId)).toBe(3);
    }, 60_000);

    it("decides nothing on a layout that was approved, sent back, taken back or sent anew while their page was open", async () => {
      const s = await sent();
      const list = await listOf(s, s.h.hallkeeper);
      await move(s, s.staff, "request-changes", { note: "Bring the window wall in" });
      expect(await decide(s, s.h.hallkeeper, "approved", WINDOW, { list })).toMatchObject({ status: 409, code: "INVALID_TRANSITION", currentStatus: "changes_requested" });
      await redrawn(s, WINDOW);
      await move(s, s.planner, "submit");
      expect(await decide(s, s.h.hallkeeper, "approved", WINDOW, { list })).toMatchObject({ status: 409, code: "SNAPSHOT_CONFLICT" });
      const newer = await listOf(s, s.h.hallkeeper);
      await move(s, s.planner, "withdraw");
      expect(await decide(s, s.h.hallkeeper, "approved", WINDOW, { list: newer })).toMatchObject({ status: 409, code: "INVALID_TRANSITION", currentStatus: "withdrawn" });
      await move(s, s.planner, "submit");
      await decide(s, s.h.hallkeeper, "approved", WINDOW);
      await move(s, s.staff, "start-review");
      await move(s, s.staff, "approve");
      expect(await decide(s, s.h.hallkeeper, "denied", WINDOW, { note: "Too late" })).toMatchObject({ status: 409, currentStatus: "approved" });
      expect(await held(s.configId)).toBe(3);
    }, 90_000);
  });

  describe("what a hallkeeper reads", () => {
    it("is the version that waits, while it waits, and the approved one in every other state", async () => {
      const s = await sent({ items: WINDOW });
      const graham = s.h.hallkeeper;
      expect(await listOf(s, graham)).toMatchObject({ version: 1, mayDecide: true, withVenue: false });
      expect(await planOf(s, graham)).toMatchObject({ reviewStatus: "under_review", version: { version: 1, snapshotId: (await listOf(s, s.staff)).snapshotId } });

      // Sent back, it is not theirs to read: nothing of it was ever approved.
      await move(s, s.staff, "request-changes", { note: "Bring it in" });
      expect(await read(s, graham)).toMatchObject({ status: 404, code: "SNAPSHOT_NOT_FOUND" });
      expect(await planOf(s, graham)).toMatchObject({ reviewStatus: "changes_requested", version: null });
      // Whoever reviews it still reads it.
      expect(await planOf(s, s.staff)).toMatchObject({ reviewStatus: "changes_requested", version: { version: 1 } });

      await redrawn(s, DOOR);
      await move(s, s.planner, "submit");
      expect(await listOf(s, graham)).toMatchObject({ version: 2, mayDecide: true });
      await decide(s, graham, "approved", DOOR);
      await move(s, s.staff, "start-review");
      await move(s, s.staff, "approve");
      expect(await listOf(s, graham)).toMatchObject({ version: 2, mayDecide: false, places: [{ decision: { decision: "approved", by: "Synthetic Graham", mine: true } }] });
      expect(await planOf(s, graham)).toMatchObject({ reviewStatus: "approved", version: { version: 2 } });
      await move(s, s.staff, "archive");
      expect(await listOf(s, graham)).toMatchObject({ version: 2, mayDecide: false });
    }, 90_000);

    it("is the approved version, and never a newer one, of a layout that was sent back or taken back since", async () => {
      const s = await sent({ items: DOOR });
      const graham = s.h.hallkeeper;
      await decide(s, s.staff, "approved", DOOR);
      await move(s, s.staff, "approve");
      // No press of today's does this to an approved layout; its row can still be found so.
      const reopened = (reviewStatus: string): Promise<unknown> => db.update(schema.configurations).set({ reviewStatus, approvedAt: null, approvedBy: null }).where(eq(schema.configurations.id, s.configId));
      await reopened("changes_requested");
      await redrawn(s, WINDOW);
      await move(s, s.h.manager, "submit");
      expect(await listOf(s, graham)).toMatchObject({ version: 2, mayDecide: true });
      expect(await planOf(s, graham)).toMatchObject({ version: { version: 2, sentBy: "Synthetic Ailsa" } });
      for (const reviewStatus of ["changes_requested", "rejected", "withdrawn"]) {
        await reopened(reviewStatus);
        expect(await listOf(s, graham), reviewStatus).toMatchObject({ version: 1, mayDecide: false });
        // It was sent by its planner, whoever sent the one after it.
        expect(await planOf(s, graham), reviewStatus).toMatchObject({ reviewStatus, version: { version: 1, sentBy: "Synthetic Planner" } });
      }
      // Its planner's own again, it is nobody's here.
      await reopened("draft");
      expect(await read(s, graham)).toMatchObject({ status: 404 });
      for (const who of [graham, s.staff, s.h.manager]) expect(await planOf(s, who), who.name).toMatchObject({ reviewStatus: "draft", version: null });
    }, 90_000);

    it("has of the layout its room, its pieces and their labels but a chair's, and no note, no guest, no message and no number to ring", async () => {
      const s = await sent({
        note: PRIVATE.withLayout,
        booking: { notes: PRIVATE.onBooking }, event: { notes: PRIVATE.onEvent, clientName: PRIVATE.client, name: "Synthetic wedding" },
        instructions: {
          specialInstructions: PRIVATE.special, accessNotes: PRIVATE.loadIn,
          dayOfContact: { name: PRIVATE.contact, role: "Best man", phone: PRIVATE.phone, email: PRIVATE.contactEmail },
          accessibility: { wheelchairSpaces: 1, notes: PRIVATE.access },
          dietary: { nutFree: 1, otherAllergies: PRIVATE.allergy },
        },
      });
      await db.insert(schema.enquiries).values({ venueId: s.h.venueId, spaceId: s.h.roomId, configurationId: s.configId, name: PRIVATE.guest, guestName: PRIVATE.guest, guestPhone: PRIVATE.enquiryPhone, email: "guest@example.test", message: PRIVATE.enquiry });
      // The layout again with a label and a note on each of its pieces, sent as a newer version.
      await move(s, s.planner, "withdraw");
      await pool.query("UPDATE placed_objects SET metadata = jsonb_build_object('notes', $2::text, 'displayLabel', 'Table 5'), coordinate_write_token = gen_random_uuid() WHERE configuration_id = $1", [s.configId, PRIVATE.onPiece]);
      const chairId = randomUUID();
      await db.insert(schema.assetDefinitions).values({ id: chairId, name: `Chair ${chairId.slice(0, 8)}`, category: "chair", widthM: "0.45", depthM: "0.45", heightM: "0.9", collisionType: "box" });
      await db.insert(schema.placedObjects).values({ configurationId: s.configId, assetDefinitionId: chairId, positionX: "3", positionY: "0", positionZ: "3", metadata: { displayLabel: PRIVATE.onChair }, coordinateWriteToken: randomUUID() });
      await move(s, s.planner, "submit", { note: PRIVATE.withLayout });
      const stored = await on.stored(s.configId);
      for (const key of IN_THE_VERSION) expect(stored, `the version itself has it: ${key}`).toContain(PRIVATE[key]);

      const graham = s.h.hallkeeper;
      const answers = [await read(s, graham), await readPlan(s, graham), await readWaiting(graham), await decide(s, graham, "approved", DOOR)];
      for (const [index, { status, body, cache }] of answers.entries()) {
        expect([200, 201], body).toContain(status);
        expect(cache).toBe("private, no-store");
        for (const [key, words] of Object.entries(PRIVATE)) expect(body.includes(words), `${key} in answer ${String(index)}`).toBe(false);
        expect(body).not.toMatch(/"(?:note|notes|instructions|dietary|accessibility|phone|email|guestCount|clientName|timing)":"?[^n]/u);
      }

      const plan = await planOf(s, graham);
      const { event, version } = plan;
      expect(plan).toMatchObject({ reviewStatus: "submitted", layoutName: "Synthetic layout", roomName: "Saloon" });
      expect(event).toEqual({ id: s.eventId, name: "Synthetic wedding", startsAt: `${FRIDAY}T18:00:00.000Z` });
      expect(Object.keys(plan).sort()).toEqual(["event", "layoutName", "reviewStatus", "roomName", "timeZone", "version"]);
      expect(Object.keys(version ?? {}).sort()).toEqual(["floorPlan", "sentAt", "sentBy", "snapshotId", "version"]);
      expect(Object.keys(version?.floorPlan ?? {}).sort()).toEqual(["coordinateSpace", "objects", "outline"]);
      expect(version?.floorPlan?.outline).toHaveLength(4);
      expect(version?.floorPlan?.objects).toHaveLength(14);
      // The chair stands on the plan, and the name typed on it does not: a line names a table, never a chair.
      expect(version?.floorPlan?.objects.filter(({ category }) => category === "chair").map(({ label }) => label)).toEqual([undefined]);
      const pieces = [...new Set((version?.floorPlan?.objects ?? []).flatMap((piece) => Object.keys(piece)))].sort();
      expect(pieces).toEqual(["assetDefinitionId", "category", "collisionType", "depthM", "label", "name", "objectId", "rotationY", "scale", "widthM", "x", "z"]);
      expect(version?.floorPlan?.objects.filter(({ label }) => label === "Table 5")).toHaveLength(13);
    }, 90_000);

    it("says who sent the version last, and when, and gives nobody's address for a name", async () => {
      const s = await sent({ items: DOOR });
      const graham = s.h.hallkeeper;
      const sends = async (): Promise<readonly Date[]> => (await db.select({ at: schema.configurationReviewHistory.createdAt, to: schema.configurationReviewHistory.toStatus }).from(schema.configurationReviewHistory)
        .where(eq(schema.configurationReviewHistory.configurationId, s.configId))).filter(({ to }) => to === "submitted").map(({ at }) => at).sort((a, b) => a.getTime() - b.getTime());
      expect((await planOf(s, graham)).version).toMatchObject({ version: 1, sentBy: "Synthetic Planner", sentAt: (await sends()).at(-1)?.toISOString() });
      // Taken back and sent again as it was, by the office for them: the same version, sent later.
      await move(s, s.planner, "withdraw");
      await move(s, s.h.manager, "submit");
      expect(await sends()).toHaveLength(2);
      expect((await planOf(s, graham)).version).toMatchObject({ version: 1, sentBy: "Synthetic Ailsa", sentAt: (await sends()).at(-1)?.toISOString() });
      await db.update(schema.users).set({ displayName: "ailsa@example.test" }).where(eq(schema.users.id, s.h.manager.id));
      expect((await planOf(s, graham)).version?.sentBy).toBe("Synthetic Ailsa");
      await db.update(schema.users).set({ name: "ailsa@example.test" }).where(eq(schema.users.id, s.h.manager.id));
      expect((await planOf(s, graham)).version?.sentBy).toBeNull();
    }, 60_000);

    it("gives the venue's own clock, and no address that somebody has typed as the layout's name", async () => {
      const h = await on.house();
      const s = await sent({ h, day: null, items: DOOR });
      const graham = h.hallkeeper, named = async (): Promise<readonly unknown[]> => [(await planOf(s, graham)).layoutName, (await waitingFor(graham)).layouts.find(({ configurationId }) => configurationId === s.configId)?.name];
      expect((await planOf(s, graham)).timeZone).toBe("Europe/London");
      await db.update(schema.venues).set({ timezone: "Pacific/Auckland" }).where(eq(schema.venues.id, h.venueId));
      expect((await planOf(s, graham)).timeZone).toBe("Pacific/Auckland");
      await db.delete(schema.eventConfigurationLinks).where(eq(schema.eventConfigurationLinks.configurationId, s.configId));
      expect(await named()).toEqual(["Synthetic layout", "Synthetic layout"]);
      await db.update(schema.configurations).set({ name: "for jane.brown@example.test" }).where(eq(schema.configurations.id, s.configId));
      expect(await named()).toEqual(["A layout in Saloon", "A layout in Saloon"]);
    }, 60_000);

    it("names the event that has the room, and none where there is none or nobody can say which", async () => {
      const h = await on.house();
      const unbooked = await sent({ h, day: null, event: { name: "guest@example.test — Wedding", eventType: "wedding" } });
      expect(await planOf(unbooked, h.hallkeeper)).toMatchObject({ event: { id: unbooked.eventId, name: "Wedding", startsAt: null } });
      const second = await on.event(h, { name: "Synthetic second" });
      await db.insert(schema.eventConfigurationLinks).values({ eventId: second, configurationId: unbooked.configId, linkType: "source_configuration" });
      expect((await planOf(unbooked, h.hallkeeper)).event).toBeNull();
      await on.book(h, second, SATURDAY);
      expect((await planOf(unbooked, h.hallkeeper)).event).toEqual({ id: second, name: "Synthetic second", startsAt: `${SATURDAY}T18:00:00.000Z` });
      await db.delete(schema.eventConfigurationLinks).where(eq(schema.eventConfigurationLinks.configurationId, unbooked.configId));
      expect((await planOf(unbooked, h.hallkeeper)).event).toBeNull();
    }, 60_000);
  });

  describe("what waits", () => {
    it("is each layout with a gangway that nobody has decided, the soonest event first and one without a day last", async () => {
      const h = await on.house();
      const none = await sent({ h, day: null, event: { name: "Undated" }, items: DOOR });
      const saturday = await sent({ h, day: SATURDAY, event: { name: "Saturday" }, begun: false });
      const friday = await sent({ h, day: FRIDAY, event: { name: "Friday" }, items: WINDOW });
      expect(await waitingFor(h.hallkeeper)).toEqual({
        total: 3,
        layouts: [
          { configurationId: friday.configId, name: "Friday", eventId: friday.eventId, startsAt: `${FRIDAY}T18:00:00.000Z`, roomId: h.roomId, roomName: "Saloon", gangways: 1 },
          { configurationId: saturday.configId, name: "Saturday", eventId: saturday.eventId, startsAt: `${SATURDAY}T18:00:00.000Z`, roomId: h.roomId, roomName: "Saloon", gangways: 2 },
          { configurationId: none.configId, name: "Undated", eventId: none.eventId, startsAt: null, roomId: h.roomId, roomName: "Saloon", gangways: 1 },
        ],
      });
      // One place of a wall decided, and the wall still waits; all of them, and it does not.
      const [first, ...rest] = WINDOW;
      await decide(friday, h.hallkeeper, "approved", first === undefined ? [] : [first]);
      expect((await waitingFor(h.hallkeeper)).layouts[0]).toMatchObject({ name: "Friday", gangways: 1 });
      await decide(friday, h.hallkeeper, "denied", rest, { note: "The trolleys pass here" });
      await decide(saturday, h.hallkeeper, "approved", DOOR);
      expect((await waitingFor(h.hallkeeper)).layouts.map(({ name, gangways }) => [name, gangways])).toEqual([["Saturday", 1], ["Undated", 1]]);
    }, 90_000);

    it("goes by the newest version and by what still stands on it, and has no layout that is not with the venue", async () => {
      const h = await on.house();
      const s = await sent({ h });
      await decide(s, h.hallkeeper, "approved", [...WINDOW, ...DOOR]);
      expect((await waitingFor(h.hallkeeper)).total).toBe(0);
      await move(s, s.staff, "request-changes", { note: "Bring it in" });
      await redrawn(s, [tight("zMin", 1, 0.5), ...DOOR]);
      expect((await waitingFor(h.hallkeeper)).total).toBe(0);
      await move(s, s.planner, "submit");
      // The door wall's decision was carried over; the window wall is narrower now.
      expect((await waitingFor(h.hallkeeper)).layouts).toMatchObject([{ configurationId: s.configId, gangways: 1 }]);
      await move(s, s.planner, "withdraw");
      expect((await waitingFor(h.hallkeeper)).total).toBe(0);
      await redrawn(s, null);
      await move(s, s.planner, "submit");
      expect((await waitingFor(h.hallkeeper)).total).toBe(0);
    }, 90_000);

    it("leaves out a layout that was deleted, and one whose event is over or was called off, and keeps one that is on now", async () => {
      const h = await on.house();
      const hour = 3_600_000, now = Date.now();
      await sent({ h, event: { name: "Over" }, booking: { startsAt: new Date(now - 5 * hour), endsAt: new Date(now - hour) } });
      await sent({ h, day: "2099-10-18", event: { name: "Called off", status: "cancelled" } });
      await sent({ h, day: "2099-10-19", event: { name: "Deleted", deletedAt: new Date() } });
      const thrownAway = await sent({ h, day: "2099-10-20", event: { name: "Its layout is deleted" } });
      await db.update(schema.configurations).set({ deletedAt: new Date() }).where(eq(schema.configurations.id, thrownAway.configId));
      await sent({ h, event: { name: "Later" } });
      await sent({ h, event: { name: "On now" }, booking: { startsAt: new Date(now - hour), endsAt: new Date(now + hour) } });
      expect((await waitingFor(h.hallkeeper)).layouts.map(({ name }) => name)).toEqual(["On now", "Later"]);
    }, 90_000);

    it("calls a layout without an event by its own name, and hands on at most twenty of them with how many there are", async () => {
      const h = await on.house();
      const one = await sent({ h, name: "The planner's own name for it", items: DOOR });
      await db.delete(schema.eventConfigurationLinks).where(eq(schema.eventConfigurationLinks.configurationId, one.configId));
      expect((await waitingFor(h.hallkeeper)).layouts).toMatchObject([{ name: "The planner's own name for it", eventId: null, startsAt: null }]);
      // Twenty more, as rows: the same version under ids of their own.
      const [layout] = await db.select().from(schema.configurations).where(eq(schema.configurations.id, one.configId));
      const [version] = await db.select().from(schema.configurationSheetSnapshots).where(eq(schema.configurationSheetSnapshots.configurationId, one.configId));
      if (layout === undefined || version === undefined) throw new Error("the first layout stands");
      for (let n = 0; n < GANGWAYS_WAITING_MAX; n += 1) {
        const id = randomUUID();
        await db.insert(schema.configurations).values({ ...layout, id, slug: id, shortCode: null, submittedAt: new Date(Date.now() + n * 1000) });
        await db.insert(schema.configurationSheetSnapshots).values({ ...version, id: randomUUID(), configurationId: id });
      }
      const waiting = await waitingFor(h.hallkeeper);
      expect(waiting.total).toBe(GANGWAYS_WAITING_MAX + 1);
      expect(waiting.layouts).toHaveLength(GANGWAYS_WAITING_MAX);
      expect(waiting.layouts[0]?.configurationId).toBe(one.configId);
    }, 90_000);

    it("is told to whoever decides there and of their own venue alone", async () => {
      const [h, elsewhere] = [await on.house(), await on.house()];
      const s = await sent({ h });
      for (const who of [h.hallkeeper, h.manager, s.staff, await on.person(h.venueId, "admin", "Synthetic Administrator")]) expect((await waitingFor(who)).total, who.name).toBe(1);
      expect(await waitingFor(elsewhere.hallkeeper)).toEqual({ layouts: [], total: 0 });
      for (const who of [s.planner, await on.person(h.venueId, "sales", "Synthetic Sales"), await on.person(null, "caterer", "Synthetic Caterer"),
        nowA(h.hallkeeper, { role: "hallkeeper", venueId: null }), nowA(h.manager, { role: "admin", venueId: null, platformRole: "admin" })]) {
        expect(await readWaiting(who), who.headers.authorization).toMatchObject({ status: 403, code: "FORBIDDEN" });
      }
      expect(await readWaiting(null)).toMatchObject({ status: 401 });
    }, 60_000);
  });

  it("names the hallkeeper who accepted a place on the setup sheet, its PDF and the day's print, and calls them the venue to its planner", async () => {
    const s = await sent({ items: DOOR });
    await decide(s, s.h.hallkeeper, "approved", DOOR, { note: "An usher stands there" });
    await move(s, s.staff, "approve");
    for (const who of [s.h.hallkeeper, s.staff]) {
      expect((await on.open(who, s.configId, s.eventId)).gangwayReview?.items, who.name).toMatchObject([{ status: "approved", reviewer: "Synthetic Graham", decisionNote: "An usher stands there" }]);
      for (const paper of [await on.printed(who, s.configId, s.eventId), await on.printedDay(who, s.h.venueId)]) {
        expect(paper, who.name).toMatch(/Accepted by Synthetic Graham, \d{1,2} \w{3} \d{2}:\d{2}\./u);
      }
    }
    await letInTo(db, s.eventId, s.planner.id);
    expect(JSON.stringify(await on.open(s.planner, s.configId, s.eventId))).not.toContain("Graham");
    const paper = await on.printed(s.planner, s.configId, s.eventId);
    expect(paper).toMatch(/Accepted by the venue, \d{1,2} \w{3} \d{2}:\d{2}\./u);
    expect(paper).not.toContain("Graham");
  }, 90_000);
});
