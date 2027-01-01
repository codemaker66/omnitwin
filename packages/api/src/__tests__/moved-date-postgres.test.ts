import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  BookingMovedAgainSchema,
  BroughtAlongSchema,
  DayLeftBehindSchema,
  ProposalOutOfDateSchema,
  proposalVersionPayloadDigest,
  type Booking,
  type BroughtAlong,
  type DayLeftBehind,
  type HeldDays,
  type ProposalFacts,
  type ProposalOutOfDate,
  type ProposalVersionPayload,
} from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { bookingRoutes } from "../routes/bookings.js";
import { calendarRoutes } from "../routes/calendar.js";
import { enquiryRoutes } from "../routes/enquiries.js";
import { opportunityRoutes } from "../routes/opportunities.js";
import { proposalRoutes, proposalShareRoutes } from "../routes/proposals.js";
import { executeDiaryCommand, realDiaryCommandDeps } from "../services/diary-commands.js";
import { insertBoundBookings } from "../services/event-binding.js";
import { tellLeftBehind } from "../services/moved-date.js";

// ---------------------------------------------------------------------------
// A moved booking says what still carries the day it left (T-948), through the
// real routes on migrated PostgreSQL.
//
// The office moves a held wedding from Saturday 13 to Friday 12 March 2027.
// The enquiry, the deal and the proposal its client was sent used to go on
// saying the 13th, and nobody was told. These hold: what the answer names, and
// to whom; the press that brings the enquiry and the deal along, once however
// often it is sent; the way back; and the mark on a sent proposal, on every
// desk that shows it, until a version for the new day is sent. And an event on
// several days: which of them the wedding is on is written down nowhere, so the
// person is asked and no day is guessed.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Moved date tests require the explicit disposable platform database");
  }
}

process.env["NODE_ENV"] = "test";

const FRIDAY = "2027-03-12", SATURDAY = "2027-03-13", NEXT_SATURDAY = "2027-03-20";
const SENT_AT = "2027-02-02T10:00:00.000Z";
/** That day's afternoon and evening, in winter time. */
const on = (day: string) => ({ startsAt: `${day}T14:00:00.000Z`, endsAt: `${day}T23:00:00.000Z` });
/** From the one day's afternoon to the other day's evening. */
const through = (first: string, last: string) => ({ startsAt: on(first).startsAt, endsAt: on(last).endsAt });
const days = (from: string, to = from): HeldDays => ({ from, to });

type Role = "staff" | "admin" | "manager" | "sales" | "hallkeeper" | "planner" | "client";
type Headers = Record<string, string>;
interface Reply { readonly status: number; readonly text: string; readonly body: { readonly data?: unknown; readonly code?: string; readonly details?: unknown; readonly leftBehind?: DayLeftBehind | null } }

describe.skipIf(target === undefined)("what still carries the day a moved booking left, on the migrated disposable database", () => {
  const applicationName = `moved_date_${randomUUID()}`;
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: applicationName, max: 8, options: "-c statement_timeout=10000 -c lock_timeout=8000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(bookingRoutes, { db, prefix: "/bookings" });
    await server.register(calendarRoutes, { db, prefix: "/calendar" });
    await server.register(enquiryRoutes, { db, prefix: "/enquiries" });
    await server.register(opportunityRoutes, { db, prefix: "/opportunities" });
    await server.register(proposalRoutes, { db, prefix: "/proposals" });
    await server.register(proposalShareRoutes, { db, prefix: "/proposal-share" });
    await server.ready();
  }, 60_000);

  afterEach(() => { vi.restoreAllMocks(); });
  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  // -------------------------------------------------------------------------
  // A venue with one held wedding on Saturday 13 March, its enquiry, its deal
  // and the proposal its client was sent, all for that Saturday.
  // -------------------------------------------------------------------------

  interface Venue { readonly venueId: string; readonly hallId: string; readonly saloonId: string; readonly people: Readonly<Record<Role, { readonly id: string; readonly headers: Headers }>> }

  async function venue(timezone = "Europe/London"): Promise<Venue> {
    const venueId = randomUUID(), hallId = randomUUID(), saloonId = randomUUID();
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY moved date", slug: venueId, address: "Disposable fixture", timezone });
    const outline = [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }];
    await db.insert(schema.spaces).values([
      { id: hallId, venueId, name: "Grand Hall", slug: "grand-hall", widthM: "20", lengthM: "20", heightM: "6", floorPlanOutline: outline },
      { id: saloonId, venueId, name: "Saloon", slug: "saloon", widthM: "20", lengthM: "20", heightM: "4", floorPlanOutline: outline },
    ]);
    const roles: readonly Role[] = ["staff", "admin", "manager", "sales", "hallkeeper", "planner", "client"];
    const made = roles.map((role) => {
      const id = randomUUID(), house = role !== "planner" && role !== "client";
      const user = { id, email: `${id}@example.test`, role, venueId: house ? venueId : null, platformRole: "none" as const };
      return { role, row: { ...user, name: `Test ${role}` }, headers: { authorization: `Bearer ${JSON.stringify(user)}` } };
    });
    await db.insert(schema.users).values(made.map(({ row }) => row));
    const of = (role: Role) => {
      const one = made.find((person) => person.role === role);
      if (one === undefined) throw new Error("no such person");
      return { id: one.row.id, headers: one.headers };
    };
    return {
      venueId, hallId, saloonId,
      people: { staff: of("staff"), admin: of("admin"), manager: of("manager"), sales: of("sales"), hallkeeper: of("hallkeeper"), planner: of("planner"), client: of("client") },
    };
  }

  async function hold(v: Venue, over: Partial<typeof schema.bookings.$inferInsert> = {}): Promise<Booking> {
    const [row] = await insertBoundBookings(db, [{
      venueId: v.venueId, spaceId: v.hallId, kind: "hold", title: "Grant wedding", eventType: "wedding", createdBy: v.people.staff.id,
      startsAt: new Date(on(SATURDAY).startsAt), endsAt: new Date(on(SATURDAY).endsAt), rank: 1, ownerUserId: v.people.staff.id,
      decisionAt: new Date("2027-02-20T10:00:00.000Z"), nextAction: "Ring the client", nextActionDueAt: new Date("2027-02-15T10:00:00.000Z"), ...over,
    }]);
    if (row === undefined) throw new Error("the hold was not kept");
    return read(row.id, v);
  }

  async function read(bookingId: string, v: Venue): Promise<Booking> {
    return (await call("GET", `/bookings/${bookingId}`, v.people.staff.headers)).body.data as Booking;
  }

  async function enquiry(v: Venue, over: Partial<typeof schema.enquiries.$inferInsert> = {}): Promise<string> {
    const [row] = await db.insert(schema.enquiries).values({
      venueId: v.venueId, spaceId: v.hallId, name: "Ailsa Grant", email: "ailsa@example.test", state: "approved", eventType: "wedding",
      preferredDate: SATURDAY, estimatedGuests: 120, ...over,
    }).returning({ id: schema.enquiries.id });
    if (row === undefined) throw new Error("the enquiry was not kept");
    return row.id;
  }

  async function deal(v: Venue, over: Partial<typeof schema.opportunities.$inferInsert> = {}): Promise<string> {
    const [row] = await db.insert(schema.opportunities).values({
      venueId: v.venueId, title: "Grant wedding, spring", stage: "proposal_sent", preferredDate: SATURDAY, ...over,
    }).returning({ id: schema.opportunities.id });
    if (row === undefined) throw new Error("the deal was not kept");
    return row.id;
  }

  const FACTS: ProposalFacts = { eventDate: SATURDAY, guestCount: 120, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall" };

  /** A proposal whose version 1 was sent, for that day; `facts` null for a version from before each kept them. */
  async function proposal(v: Venue, over: Partial<typeof schema.proposals.$inferInsert> = {}, facts: ProposalFacts | null = FACTS): Promise<string> {
    const payload: ProposalVersionPayload = {
      schemaVersion: "venviewer.proposal-version.v1", title: "A spring wedding", clientMessage: null, configurationId: null, layoutRevision: null,
      capacityNote: null, quote: null, ...(facts === null ? {} : { facts }),
    };
    const [row] = await db.insert(schema.proposals).values({
      venueId: v.venueId, title: "A spring wedding", status: "sent", currentVersion: 1, sentVersion: 1, sentAt: new Date(SENT_AT), ...over,
    }).returning({ id: schema.proposals.id });
    if (row === undefined) throw new Error("the proposal was not kept");
    await db.insert(schema.proposalVersions).values({ proposalId: row.id, version: 1, payload, sourceHash: proposalVersionPayloadDigest(payload) });
    return row.id;
  }

  interface Wedding extends Venue { readonly booking: Booking; readonly eventId: string; readonly enquiryId: string; readonly dealId: string; readonly proposalId: string }

  async function wedding(facts: ProposalFacts | null = FACTS, v?: Venue, held: HeldDays = days(SATURDAY)): Promise<Wedding> {
    const at = v ?? await venue();
    const enquiryId = await enquiry(at);
    const booking = await hold(at, { enquiryId, startsAt: new Date(on(held.from).startsAt), endsAt: new Date(on(held.to).endsAt) });
    const { eventId } = booking;
    if (eventId === null) throw new Error("the hold has no event");
    await db.update(schema.enquiries).set({ eventId }).where(eq(schema.enquiries.id, enquiryId));
    const dealId = await deal(at, { eventId, sourceEnquiryId: enquiryId });
    const proposalId = await proposal(at, { eventId, opportunityId: dealId }, facts);
    return { ...at, booking, eventId, enquiryId, dealId, proposalId };
  }

  async function call(method: "GET" | "POST" | "PATCH", url: string, headers: Headers, payload?: Record<string, unknown>): Promise<Reply> {
    const res = await server.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
    return { status: res.statusCode, text: res.body, body: res.body === "" ? {} : res.json() };
  }

  /** A move as the Diary sends it: under a key, saying what the person saw. */
  function move(v: Venue, booking: Booking, day: string, how: { readonly headers?: Headers; readonly key?: string; readonly times?: { startsAt: string; endsAt: string } } = {}): Promise<Reply> {
    return call("PATCH", `/bookings/${booking.id}`, { ...how.headers ?? v.people.staff.headers, "idempotency-key": how.key ?? randomUUID() }, {
      ...how.times ?? on(day), seen: { startsAt: booking.startsAt, endsAt: booking.endsAt },
    });
  }

  const bring = (v: Venue, bookingId: string, body: Record<string, unknown>, headers: Headers = v.people.staff.headers): Promise<Reply> =>
    call("POST", `/bookings/${bookingId}/bring-along`, headers, body);

  async function dates(w: Pick<Wedding, "enquiryId" | "dealId">): Promise<{ readonly enquiry: string | null; readonly deal: string | null }> {
    const { rows: [row] } = await pool.query<{ enquiry: string | null; deal: string | null }>(
      "SELECT (SELECT preferred_date::text FROM enquiries WHERE id = $1) AS enquiry, (SELECT preferred_date::text FROM opportunities WHERE id = $2) AS deal", [w.enquiryId, w.dealId]);
    if (row === undefined) throw new Error("nothing was read");
    return row;
  }

  const left = (reply: Reply): DayLeftBehind | null => {
    expect(reply.status, reply.text).toBe(200);
    return DayLeftBehindSchema.nullable().parse(reply.body.leftBehind);
  };
  /** What was named, the days it says and the days the booking stands on now. */
  const names = (told: DayLeftBehind | null) => told === null ? null : {
    from: [...new Set([...told.enquiries, ...told.deals].map(({ day }) => day).concat(told.proposals.map(({ madeFor }) => madeFor)))].join(" and "),
    to: told.held.from === told.held.to ? told.held.from : `${told.held.from} to ${told.held.to}`,
    enquiries: told.enquiries.map(({ id }) => id), deals: told.deals.map(({ id }) => id), proposals: told.proposals.map(({ id }) => id),
  };
  const both = (w: Wedding) => ({ eventDays: [days(FRIDAY)], from: SATURDAY, to: FRIDAY, enquiryIds: [w.enquiryId], dealIds: [w.dealId] });
  const brought = (reply: Reply): BroughtAlong => {
    expect(reply.status, reply.text).toBe(200);
    return BroughtAlongSchema.parse(reply.body.data);
  };

  async function mark(w: Pick<Wedding, "proposalId" | "people">, headers = w.people.staff.headers): Promise<ProposalOutOfDate | null> {
    const { body } = await call("GET", `/proposals/${w.proposalId}`, headers);
    return ProposalOutOfDateSchema.nullable().parse((body.data as { outOfDate?: unknown }).outOfDate);
  }

  // -------------------------------------------------------------------------

  describe("the answer to a move", () => {
    it("names the enquiry, the deal and the proposal its client has, all still on Saturday 13 March", async () => {
      const w = await wedding();
      expect((await move(w, w.booking, FRIDAY)).body.leftBehind).toEqual({
        held: days(FRIDAY),
        eventDays: [days(FRIDAY)],
        enquiries: [{ id: w.enquiryId, name: "Ailsa Grant", day: SATURDAY, mayBring: true }],
        deals: [{ id: w.dealId, title: "Grant wedding, spring", day: SATURDAY, mayBring: true }],
        proposals: [{
          id: w.proposalId, title: "A spring wedding", clientName: "Ailsa Grant", status: "sent", sentAt: SENT_AT,
          madeFor: SATURDAY, heldOn: [days(FRIDAY)], takesFrom: { record: "deal", id: w.dealId, day: SATURDAY },
        }],
        showing: [],
      });
      // The move changed none of them.
      expect(await dates(w)).toEqual({ enquiry: SATURDAY, deal: SATURDAY });
    });

    it("says the same over the live channel, and to a move sent without a key", async () => {
      const w = await wedding();
      const actor = { id: w.people.staff.id, role: "staff", venueId: w.venueId, platformRole: "none" as const };
      const { ack, changed } = await executeDiaryCommand(db, actor, w.venueId, {
        kind: "booking.update", commandId: randomUUID(), bookingId: w.booking.id, payload: on(FRIDAY),
      }, realDiaryCommandDeps(db));
      expect(names(ack.leftBehind ?? null)).toEqual({ from: SATURDAY, to: FRIDAY, enquiries: [w.enquiryId], deals: [w.dealId], proposals: [w.proposalId] });
      // What every screen of the venue hears of the change names nothing.
      expect(changed).toEqual({ kind: "booking.updated", bookingId: w.booking.id, venueId: w.venueId });

      // Moved on from the 12th with nothing brought along: all three are still for a day the event is not on, whichever day this move left.
      const plain = await call("PATCH", `/bookings/${w.booking.id}`, w.people.staff.headers, on("2027-03-11"));
      expect(names(left(plain))).toEqual({ from: SATURDAY, to: "2027-03-11", enquiries: [w.enquiryId], deals: [w.dealId], proposals: [w.proposalId] });
      const x = await wedding();
      expect(names(left(await call("PATCH", `/bookings/${x.booking.id}`, x.people.staff.headers, on(FRIDAY))))).toMatchObject({ from: SATURDAY, to: FRIDAY, deals: [x.dealId] });
    });

    it("tells it again when the same move is asked for again because its answer never came", async () => {
      const w = await wedding();
      const key = randomUUID();
      const first = await move(w, w.booking, FRIDAY, { key });
      const again = await move(w, w.booking, FRIDAY, { key });
      expect(left(again)).toEqual(left(first));
      // Pressed afresh from a page that still shows the 13th, the booking is there already: it is told too.
      expect(left(await move(w, w.booking, FRIDAY))).toEqual(left(first));
      // A second asking that says nothing of what it saw is told nothing: the record of a move keeps no day.
      const silent = randomUUID();
      const x = await wedding();
      const headers = { ...x.people.staff.headers, "idempotency-key": silent };
      expect(names(left(await call("PATCH", `/bookings/${x.booking.id}`, headers, on(FRIDAY))))).toMatchObject({ from: SATURDAY });
      expect((await call("PATCH", `/bookings/${x.booking.id}`, headers, on(FRIDAY))).body).not.toHaveProperty("leftBehind");
      // Over the live channel, which asks again under the same command when the line drops before its answer.
      const y = await wedding();
      const actor = { id: y.people.staff.id, role: "staff", venueId: y.venueId, platformRole: "none" as const };
      const command = {
        kind: "booking.update" as const, commandId: randomUUID(), bookingId: y.booking.id,
        payload: { ...on(FRIDAY), seen: { startsAt: y.booking.startsAt, endsAt: y.booking.endsAt } },
      };
      const said = async () => (await executeDiaryCommand(db, actor, y.venueId, command, realDiaryCommandDeps(db))).ack;
      const [heard, replayed] = [await said(), await said()];
      expect([heard.replay, replayed.replay]).toEqual([false, true]);
      expect(names(replayed.leftBehind ?? null)).toEqual({ from: SATURDAY, to: FRIDAY, enquiries: [y.enquiryId], deals: [y.dealId], proposals: [y.proposalId] });
      expect(replayed.leftBehind).toEqual(heard.leftBehind);
      // Asked again once a colleague has moved it further: not moved back, and told as it stands now.
      expect(names(left(await move(y, await read(y.booking.id, y), "2027-03-11", { headers: y.people.admin.headers })))).toMatchObject({ enquiries: [y.enquiryId], deals: [y.dealId], proposals: [y.proposalId] });
      const later = await said();
      expect([later.replay, names(later.leftBehind ?? null)]).toEqual([true, { from: SATURDAY, to: "2027-03-11", enquiries: [y.enquiryId], deals: [y.dealId], proposals: [y.proposalId] }]);
      expect((await read(y.booking.id, y)).startsAt).toBe(on("2027-03-11").startsAt);
    });

    it("says nothing of a change within the day, of the room, or of anything else about the booking", async () => {
      const w = await wedding();
      expect(left(await move(w, w.booking, SATURDAY, { times: { startsAt: `${SATURDAY}T10:00:00.000Z`, endsAt: `${SATURDAY}T20:00:00.000Z` } }))).toBeNull();
      const renamed = await call("PATCH", `/bookings/${w.booking.id}`, w.people.staff.headers, { title: "Grant and Reid wedding", spaceId: w.saloonId });
      expect(renamed.status).toBe(200);
      expect(renamed.body).not.toHaveProperty("leftBehind");
    });

    it("names an open record on a day the event was never on too, and no closed enquiry, lost deal or draft", async () => {
      const w = await wedding();
      await db.update(schema.enquiries).set({ preferredDate: NEXT_SATURDAY }).where(eq(schema.enquiries.id, w.enquiryId));
      await deal(w, { sourceEnquiryId: w.enquiryId, stage: "lost" });
      await enquiry(w, { eventId: w.eventId, state: "rejected" });
      await enquiry(w, { eventId: w.eventId, state: "draft" });
      await proposal(w, { eventId: w.eventId, status: "draft", sentVersion: null, sentAt: null });
      await proposal(w, { eventId: w.eventId, status: "withdrawn" });
      expect(names(left(await move(w, w.booking, FRIDAY)))).toEqual({ from: `${NEXT_SATURDAY} and ${SATURDAY}`, to: FRIDAY, enquiries: [w.enquiryId], deals: [w.dealId], proposals: [w.proposalId] });
    });

    it("is null when nothing says the old day", async () => {
      const w = await venue();
      const booking = await hold(w);
      expect(left(await move(w, booking, FRIDAY))).toBeNull();
    });

    it("reads a day by the venue's own clock, and an evening that ends after midnight as one", async () => {
      // 23:30 on Saturday 12 June in Glasgow is 22:30 in universal time; in Auckland the same instant is already Sunday.
      const late = { startsAt: "2027-06-12T22:30:00.000Z", endsAt: "2027-06-13T01:30:00.000Z" };
      for (const [zone, was, now] of [["Europe/London", "2027-06-12", "2027-06-11"], ["Pacific/Auckland", "2027-06-13", "2027-06-12"]] as const) {
        const v = await venue(zone);
        const booking = await hold(v, { startsAt: new Date(late.startsAt), endsAt: new Date(late.endsAt) });
        const dealId = await deal(v, { eventId: booking.eventId, preferredDate: was });
        const told = left(await move(v, booking, "", { times: { startsAt: "2027-06-11T22:30:00.000Z", endsAt: "2027-06-12T01:30:00.000Z" } }));
        expect(names(told)).toEqual({ from: was, to: now, enquiries: [], deals: [dealId], proposals: [] });
      }
    });

    it("asks though another live booking of the event stands on the day, and says nothing while the booking itself still does", async () => {
      // Two rooms on the 13th: the hall moves, the saloon stays. Which of the two days the records are for, nobody can tell.
      const w = await wedding();
      const saloon = await hold(w, { eventId: w.eventId, spaceId: w.saloonId });
      const all = { from: SATURDAY, to: FRIDAY, enquiries: [w.enquiryId], deals: [w.dealId], proposals: [w.proposalId] };
      const first = left(await move(w, w.booking, FRIDAY));
      expect([names(first), first?.eventDays]).toEqual([all, [days(FRIDAY), days(SATURDAY)]]);
      // The saloon follows: the event is on one day.
      const second = left(await move(w, saloon, FRIDAY));
      expect([names(second), second?.eventDays]).toEqual([all, [days(FRIDAY)]]);

      // A day added in front, to set the hall up: the wedding is still on the 13th.
      const x = await wedding();
      expect(left(await move(x, x.booking, "", { times: through(FRIDAY, SATURDAY) }))).toBeNull();
      expect(await mark(x)).toBeNull();
      // One day of the two is held, and another one: the 13th is left now.
      expect(names(left(await move(x, await read(x.booking.id, x), "2027-03-11")))).toEqual({ from: SATURDAY, to: "2027-03-11", enquiries: [x.enquiryId], deals: [x.dealId], proposals: [x.proposalId] });
      expect(await mark(x)).toMatchObject({ madeFor: SATURDAY, heldOn: [days("2027-03-11")] });
    });

    it("does not count a booking that was let go, a viewing or another event's as standing on the day", async () => {
      const w = await wedding();
      const gone = await hold(w, { eventId: w.eventId, spaceId: w.saloonId });
      expect((await call("POST", `/bookings/${gone.id}/transition`, w.people.staff.headers, { toState: "released" })).status).toBe(200);
      await db.insert(schema.bookings).values({
        venueId: w.venueId, spaceId: w.hallId, kind: "viewing", title: "A show-round", enquiryId: w.enquiryId, ownerUserId: w.people.staff.id,
        createdBy: w.people.staff.id, startsAt: new Date(`${SATURDAY}T10:00:00.000Z`), endsAt: new Date(`${SATURDAY}T11:00:00.000Z`),
      });
      await hold(w, { rank: 2, title: "Somebody else's dinner" });
      const told = left(await move(w, w.booking, FRIDAY));
      expect(names(told)).toMatchObject({ enquiries: [w.enquiryId], deals: [w.dealId], proposals: [w.proposalId] });
      expect(told?.eventDays).toEqual([days(FRIDAY)]);
    });

    it("goes by the day an option left: one of an event's two dates moved, the records on the other are not named", async () => {
      const w = await wedding();
      const second = await hold(w, { eventId: w.eventId, startsAt: new Date(on(NEXT_SATURDAY).startsAt), endsAt: new Date(on(NEXT_SATURDAY).endsAt) });
      expect(left(await move(w, second, "2027-03-27"))).toBeNull();
      expect(names(left(await move(w, w.booking, FRIDAY)))).toMatchObject({ from: SATURDAY, to: FRIDAY, deals: [w.dealId], proposals: [w.proposalId] });
      // The booking on the first of these days: where a press is refused, its answer is held against that one.
      expect(await mark(w)).toMatchObject({ madeFor: SATURDAY, heldOn: [days(FRIDAY), days("2027-03-27")], bookingId: w.booking.id });
    });

    it("leaves alone what one enquiry has in another event: neither named, nor brought along by a press that names it", async () => {
      const w = await wedding();
      const dinner = await hold(w, { spaceId: w.saloonId, title: "Grant dinner, the evening before" });
      const dinnerDeal = await deal(w, { title: "Grant dinner", eventId: dinner.eventId });
      // Two bookings from one enquiry, each with an event of its own.
      await db.update(schema.bookings).set({ enquiryId: w.enquiryId }).where(eq(schema.bookings.id, dinner.id));
      expect(dinner.eventId).not.toBe(w.eventId);
      expect(names(left(await move(w, dinner, FRIDAY)))).toEqual({ from: SATURDAY, to: FRIDAY, enquiries: [], deals: [dinnerDeal], proposals: [] });
      const answer = brought(await bring(w, dinner.id, { eventDays: [days(FRIDAY)], from: SATURDAY, to: FRIDAY, enquiryIds: [w.enquiryId], dealIds: [w.dealId, dinnerDeal] }));
      expect(answer.brought).toEqual({ enquiryIds: [], dealIds: [dinnerDeal] });
      expect(answer.left.map(({ record, id, why }) => [record, id, why])).toEqual([["enquiry", w.enquiryId, "not_open"], ["deal", w.dealId, "not_open"]]);
      expect(await dates(w)).toEqual({ enquiry: SATURDAY, deal: SATURDAY });
    });

    it("names the enquiry and the deal that a booking was made from while they are of no event yet", async () => {
      const v = await venue();
      const enquiryId = await enquiry(v);
      const dealId = await deal(v, { sourceEnquiryId: enquiryId });
      const booking = await hold(v);
      await db.update(schema.bookings).set({ enquiryId }).where(eq(schema.bookings.id, booking.id));
      expect(names(left(await move(v, booking, FRIDAY)))).toEqual({ from: SATURDAY, to: FRIDAY, enquiries: [enquiryId], deals: [dealId], proposals: [] });
    });

    it("keeps each date of a series to itself", async () => {
      const v = await venue();
      const seriesId = randomUUID();
      const series = [];
      for (const day of [SATURDAY, NEXT_SATURDAY] as const) {
        const booking = await hold(v, { seriesId, startsAt: new Date(on(day).startsAt), endsAt: new Date(on(day).endsAt) });
        series.push({ booking, dealId: await deal(v, { eventId: booking.eventId, preferredDate: day }) });
      }
      const [first, second] = series;
      if (first === undefined || second === undefined) throw new Error("no series");
      expect(names(left(await move(v, first.booking, FRIDAY)))).toEqual({ from: SATURDAY, to: FRIDAY, enquiries: [], deals: [first.dealId], proposals: [] });
      expect(names(left(await move(v, second.booking, "2027-03-19")))).toEqual({ from: NEXT_SATURDAY, to: "2027-03-19", enquiries: [], deals: [second.dealId], proposals: [] });
    });

    it("names them for an interest that is not provisional yet, and none for a block of the venue's own", async () => {
      const v = await venue();
      const enquiryId = await enquiry(v);
      const values = { venueId: v.venueId, spaceId: v.hallId, title: "Asked about", createdBy: v.people.staff.id, startsAt: new Date(on(SATURDAY).startsAt), endsAt: new Date(on(SATURDAY).endsAt), enquiryId };
      const [interest] = await db.insert(schema.bookings).values({ ...values, kind: "prospect" }).returning({ id: schema.bookings.id });
      if (interest === undefined) throw new Error("no interest");
      const before = await read(interest.id, v);
      expect(names(left(await move(v, before, FRIDAY)))).toEqual({ from: SATURDAY, to: FRIDAY, enquiries: [enquiryId], deals: [], proposals: [] });
      await db.update(schema.bookings).set({ kind: "internal_block", startsAt: new Date(on(SATURDAY).startsAt), endsAt: new Date(on(SATURDAY).endsAt) }).where(eq(schema.bookings.id, interest.id));
      expect(left(await move(v, before, FRIDAY))).toBeNull();
    });

    it("keeps and answers the move when what it left cannot be read", async () => {
      const w = await wedding();
      const actor = { id: w.people.staff.id, role: "staff", venueId: w.venueId, platformRole: "none" as const };
      // PostgreSQL refuses what it is asked, in the middle of the move's own transaction.
      const { ack } = await executeDiaryCommand(db, actor, w.venueId, { kind: "booking.update", commandId: randomUUID(), bookingId: w.booking.id, payload: on(FRIDAY) },
        { ...realDiaryCommandDeps(db), leftBehind: (conn, who, _id, stood) => tellLeftBehind(conn, who, "no booking's id", stood) });
      expect(ack).toMatchObject({ outcome: "applied", status: 200, booking: { id: w.booking.id, startsAt: on(FRIDAY).startsAt } });
      expect(ack).not.toHaveProperty("leftBehind");
      expect((await read(w.booking.id, w)).startsAt).toBe(on(FRIDAY).startsAt);
    });

    it("never waits for a second connection once the booking is moved", async () => {
      const w = await wedding();
      const alone = new Pool({ connectionString: target, max: 1, connectionTimeoutMillis: 1_500 });
      try {
        const actor = { id: w.people.staff.id, role: "staff", venueId: w.venueId, platformRole: "none" as const };
        const one = drizzle(alone, { schema });
        const { ack } = await executeDiaryCommand(one, actor, w.venueId, { kind: "booking.update", commandId: randomUUID(), bookingId: w.booking.id, payload: on(FRIDAY) }, realDiaryCommandDeps(one));
        expect(names(ack.leftBehind ?? null)).toMatchObject({ from: SATURDAY, to: FRIDAY, enquiries: [w.enquiryId], deals: [w.dealId] });
      } finally {
        await alone.end();
      }
    });
  });

  describe("who is told", () => {
    it("tells whoever may move a booking, and nobody else moves one", async () => {
      for (const role of ["staff", "admin"] as const) {
        const w = await wedding();
        expect(left(await move(w, w.booking, FRIDAY, { headers: w.people[role].headers }))).toMatchObject({ enquiries: [{ mayBring: true }], deals: [{ mayBring: true }] });
      }
      const w = await wedding();
      for (const role of ["manager", "sales", "hallkeeper", "planner", "client"] as const) {
        const refused = await move(w, w.booking, FRIDAY, { headers: w.people[role].headers });
        // Somebody of no venue is turned away before the booking is looked at.
        expect([role, refused.status]).toEqual([role, role === "planner" || role === "client" ? 400 : 403]);
        const plain = await call("PATCH", `/bookings/${w.booking.id}`, w.people[role].headers, on(FRIDAY));
        expect([role, plain.status]).toEqual([role, 403]);
        expect(refused.text + plain.text).not.toMatch(/Ailsa|spring|leftBehind/u);
      }
      expect((await read(w.booking.id, w)).startsAt).toBe(on(SATURDAY).startsAt);
    });

    it("puts no name of a deal or a proposal in what a hallkeeper reads of the Diary", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      const { headers } = w.people.hallkeeper;
      const range = new URLSearchParams({ venueId: w.venueId, from: "2027-03-01T00:00:00.000Z", to: "2027-03-31T00:00:00.000Z" }).toString();
      for (const url of [`/bookings/${w.booking.id}`, `/calendar?${range}`]) {
        const { status, text } = await call("GET", url, headers);
        expect([url, status]).toEqual([url, 200]);
        expect(text).not.toMatch(/Grant wedding, spring|A spring wedding|leftBehind|outOfDate/u);
      }
      for (const url of [`/proposals/${w.proposalId}`, "/proposals/desk", `/opportunities/${w.dealId}`, `/enquiries/${w.enquiryId}/out-of-date`]) {
        expect([url, (await call("GET", url, headers)).status]).toEqual([url, 403]);
      }
    });

    it("tells nothing at all to somebody who may not read the venue's deals, whichever road asks", async () => {
      const [w, theirs] = [await wedding(), await venue()];
      await move(w, w.booking, FRIDAY);
      const told = (role: Role, venueId: string | null, id: string) =>
        tellLeftBehind(db, { id, role, venueId, platformRole: "none" }, w.booking.id, { startsAt: new Date(on(SATURDAY).startsAt), endsAt: new Date(on(SATURDAY).endsAt) });
      expect(await told("staff", w.venueId, w.people.staff.id)).toMatchObject({ deals: [{ id: w.dealId }] });
      expect(await told("hallkeeper", w.venueId, w.people.hallkeeper.id)).toBeUndefined();
      expect(await told("planner", null, w.people.planner.id)).toBeUndefined();
      expect(await told("staff", theirs.venueId, theirs.people.staff.id)).toBeUndefined();
    });

    it("never reaches another venue: not by its booking, and not by naming its records", async () => {
      const [w, theirs] = [await wedding(), await wedding()];
      await move(w, w.booking, FRIDAY);
      await move(theirs, theirs.booking, FRIDAY);
      for (const url of [`/bookings/${theirs.booking.id}/bring-along`]) {
        const refused = await call("POST", url, w.people.staff.headers, both(theirs));
        expect(refused.status).toBe(403);
        expect(refused.text).not.toMatch(/Ailsa|spring/u);
      }
      const answer = brought(await bring(w, w.booking.id, { ...both(w), enquiryIds: [theirs.enquiryId], dealIds: [theirs.dealId, w.dealId] }));
      expect(answer.brought).toEqual({ enquiryIds: [], dealIds: [w.dealId] });
      expect(answer.left).toEqual([
        { record: "enquiry", id: theirs.enquiryId, why: "not_open", date: null }, { record: "deal", id: theirs.dealId, why: "not_open", date: null },
      ]);
      expect(await dates(theirs)).toEqual({ enquiry: SATURDAY, deal: SATURDAY });
      expect((await call("GET", `/enquiries/${theirs.enquiryId}/out-of-date`, w.people.staff.headers)).status).toBe(403);
    });
  });

  describe("bringing them along", () => {
    it("writes the date of the enquiry and of the deal, nothing else of them, and nothing of the proposal", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      const rows = async () => (await pool.query<{ e: Record<string, unknown>; o: Record<string, unknown>; p: string; v: string; h: number }>(
        `SELECT to_jsonb(e) AS e, to_jsonb(o) AS o, (SELECT to_jsonb(p)::text FROM proposals p WHERE p.id = $3) AS p,
           (SELECT string_agg(payload::text, '') FROM proposal_versions WHERE proposal_id = $3) AS v,
           (SELECT count(*)::int FROM enquiry_status_history WHERE enquiry_id = $1) + (SELECT count(*)::int FROM activities WHERE opportunity_id = $2) AS h
         FROM enquiries e, opportunities o WHERE e.id = $1 AND o.id = $2`, [w.enquiryId, w.dealId, w.proposalId])).rows[0];
      const before = await rows();
      const answer = brought(await bring(w, w.booking.id, both(w)));
      expect(answer).toEqual({ brought: { enquiryIds: [w.enquiryId], dealIds: [w.dealId] }, left: [] });
      const after = await rows();
      const but = (row: Record<string, unknown> | undefined) => ({ ...row, preferred_date: null, updated_at: null });
      expect([after?.e["preferred_date"], after?.o["preferred_date"]]).toEqual([FRIDAY, FRIDAY]);
      expect([but(after?.e), but(after?.o), after?.p, after?.v, after?.h]).toEqual([but(before?.e), but(before?.o), before?.p, before?.v, before?.h]);
      expect(String(after?.e["updated_at"]) > String(before?.e["updated_at"])).toBe(true);
    });

    it("does it once however often it is pressed, and two presses at the same moment are both answered as done", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      const [one, two] = await Promise.all([bring(w, w.booking.id, both(w)), bring(w, w.booking.id, both(w), w.people.admin.headers)]);
      const done = { enquiryIds: [w.enquiryId], dealIds: [w.dealId] };
      expect([brought(one).brought, brought(two).brought]).toEqual([done, done]);
      const { rows: [first] } = await pool.query<{ at: Date }>("SELECT updated_at AS at FROM enquiries WHERE id = $1", [w.enquiryId]);
      expect(brought(await bring(w, w.booking.id, both(w))).brought).toEqual(done);
      const { rows: [again] } = await pool.query<{ at: Date }>("SELECT updated_at AS at FROM enquiries WHERE id = $1", [w.enquiryId]);
      expect(again?.at).toEqual(first?.at);
    });

    it("writes only what it names, and leaves and says what a colleague changed meanwhile", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      expect(brought(await bring(w, w.booking.id, { ...both(w), enquiryIds: [] }))).toEqual({ brought: { enquiryIds: [], dealIds: [w.dealId] }, left: [] });
      expect(await dates(w)).toEqual({ enquiry: SATURDAY, deal: FRIDAY });

      const x = await wedding();
      await move(x, x.booking, FRIDAY);
      await db.update(schema.opportunities).set({ preferredDate: NEXT_SATURDAY }).where(eq(schema.opportunities.id, x.dealId));
      expect(brought(await bring(x, x.booking.id, both(x)))).toMatchObject({
        brought: { enquiryIds: [x.enquiryId], dealIds: [] }, left: [{ record: "deal", id: x.dealId, why: "changed", date: NEXT_SATURDAY }],
      });
      expect(await dates(x)).toEqual({ enquiry: FRIDAY, deal: NEXT_SATURDAY });
      await db.update(schema.opportunities).set({ preferredDate: null }).where(eq(schema.opportunities.id, x.dealId));
      expect(brought(await bring(x, x.booking.id, both(x))).left).toEqual([{ record: "deal", id: x.dealId, why: "changed", date: null }]);
      await db.update(schema.opportunities).set({ preferredDate: SATURDAY, stage: "lost" }).where(eq(schema.opportunities.id, x.dealId));
      expect(brought(await bring(x, x.booking.id, both(x))).left).toEqual([{ record: "deal", id: x.dealId, why: "not_open", date: null }]);
      expect((await dates(x)).deal).toBe(SATURDAY);
    });

    it("judges a date a colleague is changing in that very moment by what they keep", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      const answer = await asItLands((theirs) => theirs.query("UPDATE opportunities SET preferred_date = $2 WHERE id = $1", [w.dealId, NEXT_SATURDAY]), () => bring(w, w.booking.id, both(w)));
      expect(answer.waited).toBe(true);
      expect(brought(answer.answer).left).toEqual([{ record: "deal", id: w.dealId, why: "changed", date: NEXT_SATURDAY }]);
      expect(await dates(w)).toEqual({ enquiry: FRIDAY, deal: NEXT_SATURDAY });
    });

    it("changes nothing once the booking has been moved again, put back or let go, and says where it stands", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      const refused = async () => {
        const reply = await bring(w, w.booking.id, both(w));
        expect([reply.status, reply.body.code]).toEqual([409, "BOOKING_MOVED_AGAIN"]);
        expect(await dates(w)).toEqual({ enquiry: SATURDAY, deal: SATURDAY });
        return BookingMovedAgainSchema.parse(reply.body.details);
      };
      await move(w, await read(w.booking.id, w), "2027-03-11");
      expect(await refused()).toEqual({ held: days("2027-03-11"), eventDays: [days("2027-03-11")] });
      // Held for the day before as well now: it stands on the 12th still, and not as the person saw it.
      await move(w, await read(w.booking.id, w), "", { times: through("2027-03-11", FRIDAY) });
      expect(await refused()).toEqual({ held: days("2027-03-11", FRIDAY), eventDays: [days("2027-03-11", FRIDAY)] });
      await move(w, await read(w.booking.id, w), SATURDAY);
      expect(await refused()).toEqual({ held: days(SATURDAY), eventDays: [days(SATURDAY)] });
      expect((await call("POST", `/bookings/${w.booking.id}/transition`, w.people.staff.headers, { toState: "released" })).status).toBe(200);
      expect(await refused()).toEqual({ held: null, eventDays: [] });
    });

    it("waits for a move that is landing, and then changes nothing", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      const { answer, waited } = await asItLands((theirs) => theirs.query("UPDATE bookings SET starts_at = starts_at - interval '1 day', ends_at = ends_at - interval '1 day' WHERE id = $1", [w.booking.id]),
        () => bring(w, w.booking.id, both(w)));
      expect(waited).toBe(true);
      expect([answer.status, answer.body.code]).toEqual([409, "BOOKING_MOVED_AGAIN"]);
      expect(await dates(w)).toEqual({ enquiry: SATURDAY, deal: SATURDAY });
    });

    it("changes nothing once the event has a booking on another day than the person saw, and does so when asked with that day", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      await hold(w, { eventId: w.eventId, spaceId: w.saloonId });
      const refused = await bring(w, w.booking.id, both(w));
      const eventDays = [days(FRIDAY), days(SATURDAY)];
      expect([refused.status, refused.body.code, refused.body.details]).toEqual([409, "BOOKING_MOVED_AGAIN", { held: days(FRIDAY), eventDays }]);
      expect(await dates(w)).toEqual({ enquiry: SATURDAY, deal: SATURDAY });
      expect(brought(await bring(w, w.booking.id, { ...both(w), eventDays })).left).toEqual([]);
      expect(await dates(w)).toEqual({ enquiry: FRIDAY, deal: FRIDAY });
    });

    it("lets each bring what is theirs to change: the office both, a manager and sales the deal, the floor and the client neither", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      for (const role of ["hallkeeper", "planner", "client"] as const) {
        expect([role, (await bring(w, w.booking.id, both(w), w.people[role].headers)).status]).toEqual([role, 403]);
      }
      expect(await dates(w)).toEqual({ enquiry: SATURDAY, deal: SATURDAY });
      for (const role of ["manager", "sales"] as const) {
        const answer = brought(await bring(w, w.booking.id, both(w), w.people[role].headers));
        expect([role, answer.brought, answer.left]).toEqual([role, { enquiryIds: [], dealIds: [w.dealId] }, [{ record: "enquiry", id: w.enquiryId, why: "not_allowed", date: null }]]);
      }
      expect(await dates(w)).toEqual({ enquiry: SATURDAY, deal: FRIDAY });
      expect(brought(await bring(w, w.booking.id, both(w), w.people.admin.headers)).left).toEqual([]);
      expect(await dates(w)).toEqual({ enquiry: FRIDAY, deal: FRIDAY });
    });

    it("refuses a press that names nothing, one day twice, no day of the calendar, one the event does not stand on, or a word it does not know", async () => {
      const w = await wedding();
      const asked = both(w);
      for (const body of [{ ...asked, enquiryIds: [], dealIds: [] }, { ...asked, to: SATURDAY }, { ...asked, to: "2027-02-30" }, { ...asked, to: NEXT_SATURDAY }, { ...asked, eventDays: undefined }, { ...asked, held: days(FRIDAY) }, { ...asked, proposalIds: [w.proposalId] }, { ...asked, dealIds: ["one"] }]) {
        expect((await bring(w, w.booking.id, body)).status).toBe(400);
      }
      expect((await bring(w, randomUUID(), asked)).status).toBe(404);
    });

    it("asks a caller who is not signed in to sign in, writes nothing and names nothing", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      const press = await bring(w, w.booking.id, both(w), {});
      const marks = await call("GET", `/enquiries/${w.enquiryId}/out-of-date`, {});
      expect([press.status, marks.status]).toEqual([401, 401]);
      expect(`${press.text}${marks.text}`).not.toMatch(/Grant|spring/u);
      expect(await dates(w)).toEqual({ enquiry: SATURDAY, deal: SATURDAY });
    });
  });

  describe("undoing the move", () => {
    it("puts the booking back and names nothing when nothing was brought along", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      expect(left(await move(w, await read(w.booking.id, w), SATURDAY))).toBeNull();
      expect(await mark(w)).toBeNull();
    });

    it("names what was brought along, still on Friday 12 March, with the same offer, and changes neither by itself", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      await bring(w, w.booking.id, both(w));
      const told = left(await move(w, await read(w.booking.id, w), SATURDAY));
      expect(names(told)).toEqual({ from: FRIDAY, to: SATURDAY, enquiries: [w.enquiryId], deals: [w.dealId], proposals: [] });
      expect(await dates(w)).toEqual({ enquiry: FRIDAY, deal: FRIDAY });
      // What the client has is right again. The next version would be for the Friday, which the desk says until the deal is back.
      expect(await mark(w)).toEqual({ madeFor: SATURDAY, heldOn: [days(SATURDAY)], bookingId: w.booking.id, takesFrom: { record: "deal", id: w.dealId, day: FRIDAY }, readsIt: false });
      expect(brought(await bring(w, w.booking.id, { ...both(w), eventDays: [days(SATURDAY)], from: FRIDAY, to: SATURDAY })).left).toEqual([]);
      expect(await dates(w)).toEqual({ enquiry: SATURDAY, deal: SATURDAY });
      expect(await mark(w)).toBeNull();
    });
  });

  describe("the mark on a proposal", () => {
    it("stands on its desk, on its own, on its deal and in its enquiry's panel, and goes when the booking and its deal are put back", async () => {
      const w = await wedding();
      const expected = { madeFor: SATURDAY, heldOn: [days(FRIDAY)], bookingId: w.booking.id, takesFrom: { record: "deal", id: w.dealId, day: FRIDAY }, readsIt: false };
      const everywhere = async () => {
        const { headers } = w.people.sales;
        const desk = (await call("GET", "/proposals/desk", headers)).body.data as readonly { id: string; outOfDate: unknown }[];
        const ofDeal = (await call("GET", `/opportunities/${w.dealId}`, headers)).body.data as { proposals: readonly { id: string; outOfDate: unknown }[] };
        const ofEnquiry = (await call("GET", `/enquiries/${w.enquiryId}/out-of-date`, headers)).body.data as readonly { id: string; title: string; outOfDate: unknown }[];
        return [desk.map(({ id, outOfDate }) => [id, outOfDate]), await mark(w, headers), ofDeal.proposals.map(({ id, outOfDate }) => [id, outOfDate]), ofEnquiry];
      };
      expect(await everywhere()).toEqual([[[w.proposalId, null]], null, [[w.proposalId, null]], []]);
      await move(w, w.booking, FRIDAY);
      // Bringing the deal along changes nothing of it: the version its client has is for the 13th still.
      await bring(w, w.booking.id, both(w));
      expect(await everywhere()).toEqual([[[w.proposalId, expected]], expected, [[w.proposalId, expected]], [{ id: w.proposalId, title: "A spring wedding", outOfDate: expected }]]);
      await move(w, await read(w.booking.id, w), SATURDAY);
      const ofItsDeal = { ...expected, heldOn: [days(SATURDAY)] };
      expect(await everywhere()).toEqual([[[w.proposalId, ofItsDeal]], ofItsDeal, [[w.proposalId, ofItsDeal]], [{ id: w.proposalId, title: "A spring wedding", outOfDate: ofItsDeal }]]);
      await bring(w, w.booking.id, { ...both(w), eventDays: [days(SATURDAY)], from: FRIDAY, to: SATURDAY });
      expect(await everywhere()).toEqual([[[w.proposalId, null]], null, [[w.proposalId, null]], []]);
    });

    it("goes when a version for the new day is sent, and not while it is only written", async () => {
      const w = await wedding();
      const { headers } = w.people.staff;
      await move(w, w.booking, FRIDAY);
      await bring(w, w.booking.id, both(w));
      const stands = { madeFor: SATURDAY, heldOn: [days(FRIDAY)], bookingId: w.booking.id, takesFrom: { record: "deal", id: w.dealId, day: FRIDAY }, readsIt: false };
      const onHold = await call("POST", `/proposals/${w.proposalId}/transition`, headers, { status: "changes_requested", expectedStatus: "sent" });
      expect(onHold.body.data).toMatchObject({ status: "changes_requested", outOfDate: stands });
      const written = await call("POST", `/proposals/${w.proposalId}/versions`, headers, {
        schemaVersion: "venviewer.proposal-version.v1", title: "A spring wedding", clientMessage: "Now for the Friday.", configurationId: null, layoutRevision: null, capacityNote: null, quote: null,
      });
      expect(written.status, written.text).toBe(201);
      expect(await mark(w)).toEqual(stands);
      const sent = await call("POST", `/proposals/${w.proposalId}/transition`, headers, { status: "sent", expectedStatus: "changes_requested" });
      expect(sent.body.data).toMatchObject({ status: "sent", sentVersion: 2, outOfDate: null });
      expect(await mark(w)).toBeNull();
    });

    it("stands on one that was accepted, and on no draft, declined, withdrawn, expired or archived one", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      for (const [status, stands] of [["accepted", true], ["changes_requested", true], ["declined", false], ["withdrawn", false], ["expired", false], ["archived", false], ["draft", false]] as const) {
        await db.update(schema.proposals).set({ status }).where(eq(schema.proposals.id, w.proposalId));
        expect([status, await mark(w) !== null]).toEqual([status, stands]);
      }
    });

    it("is not there without a live booking: let go, still an interest, or none at all", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      expect(await mark(w)).not.toBeNull();
      expect((await call("POST", `/bookings/${w.booking.id}/transition`, w.people.staff.headers, { toState: "released" })).status).toBe(200);
      expect(await mark(w)).toBeNull();
      await db.insert(schema.bookings).values({
        venueId: w.venueId, spaceId: w.hallId, eventId: w.eventId, enquiryId: w.enquiryId, kind: "prospect", title: "Asked about again", createdBy: w.people.staff.id,
        startsAt: new Date(on(FRIDAY).startsAt), endsAt: new Date(on(FRIDAY).endsAt),
      });
      expect(await mark(w)).toBeNull();
      const alone = await proposal(w, { title: "Nothing held yet" });
      expect(await mark({ proposalId: alone, people: w.people })).toBeNull();
    });

    it("says every day the hall is held where the event has several bookings, once each and in order, and lets its deal be brought to any", async () => {
      const w = await wedding();
      await hold(w, { eventId: w.eventId, startsAt: new Date(on(NEXT_SATURDAY).startsAt), endsAt: new Date(on(NEXT_SATURDAY).endsAt) });
      const saloon = await hold(w, { eventId: w.eventId, spaceId: w.saloonId, startsAt: new Date(on(FRIDAY).startsAt), endsAt: new Date(on(FRIDAY).endsAt) });
      expect(await mark(w)).toBeNull();
      await move(w, w.booking, FRIDAY);
      const stands = await mark(w);
      expect(stands).toMatchObject({ madeFor: SATURDAY, heldOn: [days(FRIDAY), days(NEXT_SATURDAY)] });
      expect([w.booking.id, saloon.id]).toContain(stands?.bookingId);
      // The press that the proposal's panel makes of it, with the days it was told.
      const pressed = await bring(w, String(stands?.bookingId), { eventDays: stands?.heldOn, from: SATURDAY, to: NEXT_SATURDAY, enquiryIds: [], dealIds: [w.dealId] });
      expect(brought(pressed)).toEqual({ brought: { enquiryIds: [], dealIds: [w.dealId] }, left: [] });
      expect(await mark(w)).toMatchObject({ madeFor: SATURDAY, takesFrom: { record: "deal", id: w.dealId, day: NEXT_SATURDAY } });
    });

    it("says which record a version written now would take its day from: the deal's, the enquiry's where the deal has none, or none", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      expect(await mark(w)).toMatchObject({ takesFrom: { record: "deal", id: w.dealId, day: SATURDAY } });
      await db.update(schema.opportunities).set({ preferredDate: null }).where(eq(schema.opportunities.id, w.dealId));
      expect(await mark(w)).toMatchObject({ takesFrom: { record: "enquiry", id: w.enquiryId, day: SATURDAY } });
      await db.update(schema.enquiries).set({ preferredDate: null }).where(eq(schema.enquiries.id, w.enquiryId));
      expect(await mark(w)).toMatchObject({ madeFor: SATURDAY, takesFrom: null });
    });

    it("goes by the version its client was sent, and says nothing of one that names no day", async () => {
      const w = await wedding();
      await move(w, w.booking, FRIDAY);
      await db.update(schema.proposals).set({ currentVersion: 2 }).where(eq(schema.proposals.id, w.proposalId));
      expect(await mark(w)).toMatchObject({ madeFor: SATURDAY });
      const undated = await proposal(w, { eventId: w.eventId }, { ...FACTS, eventDate: null });
      expect(await mark({ proposalId: undated, people: w.people })).toBeNull();
      // Its event read off its deal, for one that has not taken it yet.
      const untaken = await proposal(w, { opportunityId: w.dealId });
      expect(await mark({ proposalId: untaken, people: w.people })).toMatchObject({ madeFor: SATURDAY, heldOn: [days(FRIDAY)] });
    });

    it("costs the desk one statement however many proposals it lists, and none when none was sent", async () => {
      const w = await wedding();
      const v = await venue();
      await proposal(v, { status: "draft", sentVersion: null, sentAt: null });
      const statements = async (headers: Headers): Promise<number> => {
        const asked = vi.spyOn(Object.getPrototypeOf(pool) as Pool, "query");
        expect((await call("GET", "/proposals/desk?limit=100", headers)).status).toBe(200);
        const { length } = asked.mock.calls;
        asked.mockRestore();
        return length;
      };
      const none = await statements(v.people.staff.headers);
      const one = await statements(w.people.staff.headers);
      for (let index = 0; index < 12; index += 1) await proposal(w, { eventId: w.eventId, title: `Another ${String(index)}` });
      await move(w, w.booking, FRIDAY);
      const many = await statements(w.people.staff.headers);
      expect({ none: none - one, many: many - one }).toEqual({ none: -1, many: 0 });
      const desk = (await call("GET", "/proposals/desk?limit=100", w.people.staff.headers)).body.data as readonly { outOfDate: unknown }[];
      expect(desk.filter(({ outOfDate }) => outOfDate !== null)).toHaveLength(13);
    });
  });

  describe("a version from before each kept its own day", () => {
    it("is said before the press: its client reads the deal's day, and reads the new one once the deal is brought along", async () => {
      const w = await wedding(null);
      const told = left(await move(w, w.booking, FRIDAY));
      expect(told?.showing).toEqual([{ proposalId: w.proposalId, title: "A spring wedding", sentAt: SENT_AT, record: "deal", recordId: w.dealId }]);
      expect(await mark(w)).toMatchObject({ madeFor: SATURDAY, heldOn: [days(FRIDAY)], readsIt: true });
      expect(brought(await bring(w, w.booking.id, both(w))).left).toEqual([]);
      expect(await mark(w)).toBeNull();
    });

    it("reads the enquiry's day where its deal has none, and names one that is closed whose link still opens", async () => {
      const w = await wedding(null);
      await db.update(schema.opportunities).set({ preferredDate: null }).where(eq(schema.opportunities.id, w.dealId));
      const declined = await proposal(w, { enquiryId: w.enquiryId, status: "declined", title: "The first offer", sentAt: new Date("2027-01-10T10:00:00.000Z") }, null);
      await proposal(w, { enquiryId: w.enquiryId, status: "withdrawn", title: "Its link opens no more" }, null);
      const told = left(await move(w, w.booking, FRIDAY));
      expect(told?.showing.map(({ proposalId, record, recordId }) => [proposalId, record, recordId])).toEqual([
        [declined, "enquiry", w.enquiryId], [w.proposalId, "enquiry", w.enquiryId],
      ]);
    });
  });

  // -------------------------------------------------------------------------
  // The Friday to set the hall up, the wedding on the Saturday: in one booking
  // or in two. Which of its days the wedding is on is written down nowhere, so
  // the answer gives every day of the event and the person is asked.
  // -------------------------------------------------------------------------

  describe("an event on several days", () => {
    /** That day of March 2027, and the days of March from one to another. */
    const march = (day: number): string => `2027-03-${String(day).padStart(2, "0")}`;
    const from = (first: number, last = first): HeldDays => days(march(first), march(last));
    /** The wedding on Saturday 13 March, its hall held for these days. */
    const weddingWithin = (first: number, last: number, facts: ProposalFacts | null = FACTS): Promise<Wedding> => wedding(facts, undefined, from(first, last));
    /** Another booking of the same event: the saloon, for the setting up or for the dinner. */
    const beside = (w: Wedding, first: number, last = first): Promise<Booking> =>
      hold(w, { eventId: w.eventId, spaceId: w.saloonId, startsAt: new Date(on(march(first)).startsAt), endsAt: new Date(on(march(last)).endsAt) });
    const to = async (w: Wedding, booking: Pick<Booking, "id">, first: number, last = first): Promise<DayLeftBehind | null> =>
      left(await move(w, await read(booking.id, w), "", { times: through(march(first), march(last)) }));
    /** The days that what was named says, and every day that the person is asked to choose from. */
    const asks = (told: DayLeftBehind | null) => told === null ? null : {
      records: [...new Set([...told.enquiries, ...told.deals].map(({ day }) => day))], proposals: told.proposals.map(({ madeFor }) => madeFor), on: told.eventDays,
    };
    const thirteenth = (...on: readonly HeldDays[]) => ({ records: [SATURDAY], proposals: [SATURDAY], on });
    const bothTo = (w: Wedding, day: number, ...eventDays: readonly HeldDays[]) => ({ eventDays, from: SATURDAY, to: march(day), enquiryIds: [w.enquiryId], dealIds: [w.dealId] });

    it("moved by one day, and with Undo, is asked about though the hall is held on the old day too, and no day is called the wedding's", async () => {
      const w = await weddingWithin(12, 13);
      const reply = await move(w, w.booking, "", { times: through(march(13), march(14)) });
      expect(asks(left(reply))).toEqual(thirteenth(from(13, 14)));
      expect(reply.body.leftBehind).toEqual({
        held: from(13, 14), eventDays: [from(13, 14)],
        enquiries: [{ id: w.enquiryId, name: "Ailsa Grant", day: SATURDAY, mayBring: true }],
        deals: [{ id: w.dealId, title: "Grant wedding, spring", day: SATURDAY, mayBring: true }],
        proposals: [{
          id: w.proposalId, title: "A spring wedding", clientName: "Ailsa Grant", status: "sent", sentAt: SENT_AT,
          madeFor: SATURDAY, heldOn: [from(13, 14)], takesFrom: { record: "deal", id: w.dealId, day: SATURDAY },
        }],
        showing: [],
      });
      // Put back, the API cannot know that it is the way back: it asks again. The page knows, and says nothing (useLeftBehind).
      expect(asks(await to(w, w.booking, 12, 13))).toEqual(thirteenth(from(12, 13)));
      expect([await dates(w), await mark(w)]).toEqual([{ enquiry: SATURDAY, deal: SATURDAY }, null]);
    });

    it("moved by one day, brought along and put back, names what came along, with every day to choose from", async () => {
      const w = await weddingWithin(12, 13);
      await to(w, w.booking, 13, 14);
      expect(brought(await bring(w, w.booking.id, bothTo(w, 14, from(13, 14)))).left).toEqual([]);
      expect(asks(await to(w, w.booking, 12, 13))).toMatchObject({ records: [march(14)], on: [from(12, 13)] });
      // What its client has is for a day of the event again, and the deal says a day that the hall is not held on.
      expect(await mark(w)).toEqual({ madeFor: SATURDAY, heldOn: [from(12, 13)], bookingId: w.booking.id, takesFrom: { record: "deal", id: w.dealId, day: march(14) }, readsIt: false });
    });

    it("moved on by a colleague after nobody answered, asks for the day and offers none of them as the wedding's", async () => {
      const w = await weddingWithin(12, 13);
      await to(w, w.booking, 13, 14);
      const told = await to(w, w.booking, 20, 21);
      expect(asks(told)).toEqual(thirteenth(from(20, 21)));
      expect(brought(await bring(w, w.booking.id, bothTo(w, 21, from(20, 21)))).left).toEqual([]);
      expect(await dates(w)).toEqual({ enquiry: march(21), deal: march(21) });
    });

    it("in two rooms sent to two days, asks which, and a press from the one may choose the day of the other", async () => {
      const w = await wedding();
      const saloon = await beside(w, 13);
      expect(asks(await to(w, w.booking, 20))).toEqual(thirteenth(from(13), from(20)));
      expect(asks(await to(w, saloon, 19))).toEqual(thirteenth(from(19), from(20)));
      expect(brought(await bring(w, saloon.id, bothTo(w, 20, from(19), from(20)))).left).toEqual([]);
      expect(await dates(w)).toEqual({ enquiry: march(20), deal: march(20) });
    });

    it("in two bookings, each a day later, asks about the wedding whichever was moved first", async () => {
      // The setting up first: it stands on the wedding's old day now, and the wedding goes on to the 14th.
      const w = await wedding();
      const setUp = await beside(w, 12);
      expect(await to(w, setUp, 13)).toBeNull();
      expect(asks(await to(w, w.booking, 14))).toEqual(thirteenth(from(13), from(14)));
      // The wedding first. The setting up then leaves no record behind: what the first answer asked is open still.
      const x = await wedding();
      const before = await beside(x, 12);
      expect(asks(await to(x, x.booking, 14))).toEqual(thirteenth(from(12), from(14)));
      expect(await to(x, before, 13)).toBeNull();
      // Its press is for days that are others by now: nothing is changed, and it is asked with the days as they are.
      const refused = await bring(x, x.booking.id, bothTo(x, 14, from(12), from(14)));
      expect([refused.status, refused.body.code, refused.body.details]).toEqual([409, "BOOKING_MOVED_AGAIN", { held: from(14), eventDays: [from(13), from(14)] }]);
      expect(await dates(x)).toEqual({ enquiry: SATURDAY, deal: SATURDAY });
      expect(brought(await bring(x, x.booking.id, bothTo(x, 14, from(13), from(14)))).left).toEqual([]);
      expect(await dates(x)).toEqual({ enquiry: march(14), deal: march(14) });
    });

    it("does so too for a second booking that the Diary's drawer made, and a day earlier", async () => {
      const made = async (w: Wedding, day: number): Promise<Booking> => {
        const reply = await call("POST", "/bookings", w.people.staff.headers, {
          venueId: w.venueId, spaceId: w.hallId, kind: "hold", title: "Grant wedding, the day beside", eventType: "wedding", eventId: w.eventId, ...on(march(day)),
          decisionAt: "2027-02-20T10:00:00.000Z", ownerUserId: w.people.staff.id, nextAction: "Ring them", nextActionDueAt: "2027-02-15T10:00:00.000Z",
        });
        expect(reply.status, reply.text).toBe(201);
        return reply.body.data as Booking;
      };
      for (const [stood, goes, weddingGoes] of [[12, 13, 14], [14, 13, 12]] as const) {
        const w = await wedding();
        const other = await made(w, stood);
        expect(await to(w, other, goes)).toBeNull();
        expect(asks(await to(w, w.booking, weddingGoes))).toEqual(thirteenth(...[from(goes), from(weddingGoes)].sort((one, two) => one.from.localeCompare(two.from))));
      }
    });

    it("says nothing of a day added or taken away while the booking goes on standing on the record's day, and asks once it stands elsewhere", async () => {
      const w = await weddingWithin(12, 14);
      expect(await to(w, w.booking, 12, 13)).toBeNull();
      expect(await to(w, w.booking, 12, 15)).toBeNull();
      expect(await to(w, w.booking, 11, 16)).toBeNull();
      expect(await mark(w)).toBeNull();
      expect(asks(await to(w, w.booking, 19, 22))).toEqual(thirteenth(from(19, 22)));
      expect(await mark(w)).toEqual({ madeFor: SATURDAY, heldOn: [from(19, 22)], bookingId: w.booking.id, takesFrom: { record: "deal", id: w.dealId, day: SATURDAY }, readsIt: false });
      expect(asks(await to(w, w.booking, 25, 26))).toEqual(thirteenth(from(25, 26)));
    });

    it("of three days moved by one asks with all three, and with the three of before when it is put back", async () => {
      const w = await weddingWithin(12, 14);
      expect(asks(await to(w, w.booking, 13, 15))).toEqual(thirteenth(from(13, 15)));
      expect(asks(await to(w, w.booking, 12, 14))).toEqual(thirteenth(from(12, 14)));
    });

    it("counts an evening past midnight as one day, and one past four as two, and asks when those two are moved", async () => {
      const w = await wedding();
      const evening = async (first: number, last: string) => left(await move(w, await read(w.booking.id, w), "", { times: { startsAt: `${march(first)}T15:00:00.000Z`, endsAt: `${march(first + 1)}T${last}:00.000Z` } }));
      expect(await evening(13, "03:00")).toBeNull();
      expect(await evening(13, "04:30")).toBeNull();
      expect(asks(await evening(12, "04:30"))).toEqual(thirteenth(from(12, 13)));
      expect(asks(await evening(13, "04:30"))).toEqual(thirteenth(from(13, 14)));
    });

    it("cut back to the day before the wedding, says what is left on the wedding's day, and nothing once that day is back", async () => {
      const w = await weddingWithin(12, 13);
      expect(asks(left(await call("PATCH", `/bookings/${w.booking.id}`, w.people.staff.headers, { endsAt: on(FRIDAY).endsAt })))).toEqual(thirteenth(from(12)));
      expect(await to(w, w.booking, 12, 13)).toBeNull();
      expect(asks(await to(w, w.booking, 19, 20))).toEqual(thirteenth(from(19, 20)));
      expect(await to(w, w.booking, 12, 13)).toBeNull();
    });

    it("is not told when one save moves the wedding and keeps the hall on its old day: nobody can see that from the booking", async () => {
      const w = await wedding();
      expect(await to(w, w.booking, 12, 13)).toBeNull();
      expect(await mark(w)).toBeNull();
    });

    it("is marked where the deal says another of its days than the version the client has, on every desk, until one for that day is sent", async () => {
      const w = await weddingWithin(12, 13);
      await to(w, w.booking, 13, 14);
      // Nothing says the 14th yet, so nobody can tell that the client's day is wrong.
      expect(await mark(w)).toBeNull();
      brought(await bring(w, w.booking.id, bothTo(w, 14, from(13, 14))));
      const stands = { madeFor: SATURDAY, heldOn: [from(13, 14)], bookingId: w.booking.id, takesFrom: { record: "deal", id: w.dealId, day: march(14) }, readsIt: false };
      const { headers } = w.people.staff;
      const desk = (await call("GET", "/proposals/desk", headers)).body.data as readonly { outOfDate: unknown }[];
      const ofDeal = (await call("GET", `/opportunities/${w.dealId}`, headers)).body.data as { proposals: readonly { outOfDate: unknown }[] };
      const ofEnquiry = (await call("GET", `/enquiries/${w.enquiryId}/out-of-date`, headers)).body.data as readonly { outOfDate: unknown }[];
      expect([await mark(w), ...[desk, ofDeal.proposals, ofEnquiry].map((rows) => rows.map(({ outOfDate }) => outOfDate))]).toEqual([stands, [stands], [stands], [stands]]);
      await call("POST", `/proposals/${w.proposalId}/transition`, headers, { status: "changes_requested", expectedStatus: "sent" });
      await call("POST", `/proposals/${w.proposalId}/versions`, headers, {
        schemaVersion: "venviewer.proposal-version.v1", title: "A spring wedding", clientMessage: "Now for the Sunday.", configurationId: null, layoutRevision: null, capacityNote: null, quote: null,
      });
      expect(await mark(w)).toEqual(stands);
      expect((await call("POST", `/proposals/${w.proposalId}/transition`, headers, { status: "sent", expectedStatus: "changes_requested" })).body.data).toMatchObject({ sentVersion: 2, outOfDate: null });
    });

    it("moved as an interest, names the proposal its client has, with an event and without one", async () => {
      const w = await wedding();
      const values = { venueId: w.venueId, spaceId: w.hallId, kind: "prospect" as const, title: "Asked about", createdBy: w.people.staff.id, startsAt: new Date(on(SATURDAY).startsAt), endsAt: new Date(on(SATURDAY).endsAt) };
      const interest = async (over: Partial<typeof schema.bookings.$inferInsert>, v: Venue): Promise<Booking> => {
        const [row] = await db.insert(schema.bookings).values({ ...values, venueId: v.venueId, spaceId: v.hallId, createdBy: v.people.staff.id, ...over }).returning({ id: schema.bookings.id });
        if (row === undefined) throw new Error("no interest");
        return read(row.id, v);
      };
      const ofEvent = await interest({ eventId: w.eventId }, w);
      // While the hall is held on the 13th by the wedding itself, the day to choose from is that of either.
      expect(asks(left(await move(w, ofEvent, FRIDAY)))).toEqual(thirteenth(from(12), from(13)));
      await move(w, await read(ofEvent.id, w), SATURDAY);
      expect((await call("POST", `/bookings/${w.booking.id}/transition`, w.people.staff.headers, { toState: "released" })).status).toBe(200);
      const told = left(await move(w, await read(ofEvent.id, w), FRIDAY));
      expect(asks(told)).toEqual(thirteenth(from(12)));
      // No hall is held, so the desk has no mark for it.
      expect([told?.proposals[0]?.heldOn, await mark(w)]).toEqual([[], null]);

      const v = await venue();
      const enquiryId = await enquiry(v);
      const dealId = await deal(v, { sourceEnquiryId: enquiryId });
      const proposalId = await proposal(v, { opportunityId: dealId });
      expect(names(left(await move(v, await interest({ enquiryId }, v), FRIDAY)))).toEqual({ from: SATURDAY, to: FRIDAY, enquiries: [enquiryId], deals: [dealId], proposals: [proposalId] });
    });

    it("offers the deal no press beside the proposal while an interest of the event stands on a day that the mark does not say", async () => {
      const w = await wedding();
      await to(w, w.booking, 12);
      expect(await mark(w)).toMatchObject({ bookingId: w.booking.id });
      await db.insert(schema.bookings).values({
        venueId: w.venueId, spaceId: w.saloonId, eventId: w.eventId, kind: "prospect", title: "Asked about as well", createdBy: w.people.staff.id,
        startsAt: new Date(on(NEXT_SATURDAY).startsAt), endsAt: new Date(on(NEXT_SATURDAY).endsAt),
      });
      expect(await mark(w)).toMatchObject({ heldOn: [from(12)], bookingId: null });
    });

    it("lets a press through to a day the person saw and to no other, and waits for a move of any booking of the event", async () => {
      const w = await weddingWithin(19, 20);
      await to(w, w.booking, 26, 27);
      for (const body of [bothTo(w, 20, from(26, 27)), { ...bothTo(w, 27, from(26, 27)), eventDays: [] }]) expect((await bring(w, w.booking.id, body)).status).toBe(400);
      const other = await beside(w, 30);
      const asked = bothTo(w, 30, from(26, 27), from(30));
      const { answer, waited } = await asItLands((theirs) => theirs.query("UPDATE bookings SET starts_at = starts_at + interval '1 day', ends_at = ends_at + interval '1 day' WHERE id = $1", [other.id]),
        () => bring(w, w.booking.id, asked));
      expect([waited, answer.status, answer.body.details]).toEqual([true, 409, { held: from(26, 27), eventDays: [from(26, 27), from(31)] }]);
      expect(await dates(w)).toEqual({ enquiry: SATURDAY, deal: SATURDAY });
    });

    it("holds the event's bookings in the order that a move does, so that neither waits for the other", async () => {
      const w = await wedding();
      // An interest whose id comes before every other.
      const id = `00000000-0000-4000-8000-${randomUUID().slice(24)}`;
      await db.insert(schema.bookings).values({
        id, venueId: w.venueId, spaceId: w.saloonId, eventId: w.eventId, kind: "prospect", title: "Asked about as well", createdBy: w.people.staff.id,
        startsAt: new Date(on(FRIDAY).startsAt), endsAt: new Date(on(FRIDAY).endsAt),
      });
      await to(w, w.booking, 12);
      // A move of the interest holds the room's holds, and then the interest itself.
      const holds = (bookingId: string) => (theirs: PoolClient) => theirs.query("SELECT id FROM bookings WHERE id = $1 FOR UPDATE", [bookingId]);
      const { answer, waited } = await asItLands(holds(w.booking.id), () => bring(w, w.booking.id, both(w)), holds(id));
      expect([waited, brought(answer).left]).toEqual([true, []]);
    });

    it("on the day the clocks go forward, counts days and not hours", async () => {
      // The night to Sunday 28 March 2027 has 23 hours in Glasgow.
      const v = await venue();
      const booking = await hold(v, { startsAt: new Date("2027-03-20T18:00:00.000Z"), endsAt: new Date("2027-03-21T22:00:00.000Z") });
      const dealId = await deal(v, { eventId: booking.eventId, preferredDate: march(21) });
      const told = left(await move(v, booking, "", { times: { startsAt: "2027-03-27T18:00:00.000Z", endsAt: "2027-03-28T21:00:00.000Z" } }));
      expect(told).toMatchObject({ held: from(27, 28), eventDays: [from(27, 28)], deals: [{ id: dealId, day: march(21) }] });
    });

    it("walked at random: no day stands alone that is not the wedding's, and none is silent while no record says it", async () => {
      // Thirty events from one seed, each of one or two bookings of one to three days, the wedding on a day of the first. This walk
      // knows where the wedding goes, which the program does not. A booking is moved whole, and the wedding with it, or is made
      // longer or shorter round the wedding. (Both in one save is the case that is not told, above.) A move may be taken back, and
      // the person may answer with the right day or leave the question open. An open question stays on their page, so what an
      // earlier answer asked counts until it is answered.
      let state = 948;
      const below = (many: number): number => {
        state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
        return Math.floor(state / 65_536) % many;
      };
      const each = ({ from: first, to: last }: HeldDays): number[] => {
        const all: number[] = [];
        for (let day = Number(first.slice(8)); day <= Number(last.slice(8)); day += 1) all.push(day);
        return all;
      };
      let asked = 0, pressed = 0;
      for (let event = 0; event < 30; event += 1) {
        const first = 13 - below(3), last = Math.max(13, first + below(3));
        const w = await weddingWithin(first, last);
        const stands = [{ id: w.booking.id, first, last }];
        let wed = 13;
        if (below(3) > 0) {
          const day = 11 + below(5), end = day + below(3);
          stands.push({ id: (await beside(w, day, end)).id, first: day, last: end });
        }
        let question: DayLeftBehind | null = null;
        let back: (() => Promise<DayLeftBehind | null>) | null = null;
        const walked = [`event ${String(event)}: ${JSON.stringify(stands)}`];
        for (let turn = 0; turn < 3; turn += 1) {
          const booking = stands[below(stands.length)];
          if (booking === undefined) throw new Error("no booking");
          const was = { first: booking.first, last: booking.last, wed };
          let told: DayLeftBehind | null;
          if (back !== null && below(3) === 0) {
            told = await back();
            back = null;
            walked.push("undo");
          } else {
            const isTheWedding = booking === stands[0];
            if (below(4) > 0) {
              const by = (1 + below(7)) * (below(2) === 0 || booking.first < 9 ? 1 : -1);
              Object.assign(booking, { first: booking.first + by, last: booking.last + by });
              if (isTheWedding) wed += by;
            } else {
              const around = isTheWedding ? wed : booking.first;
              const start = around - below(2);
              Object.assign(booking, { first: start, last: Math.max(around, start + below(3)) });
            }
            told = await to(w, booking, booking.first, booking.last);
            walked.push(`${isTheWedding ? "wedding" : "other"} to ${String(booking.first)}-${String(booking.last)}`);
            back = async () => {
              Object.assign(booking, { first: was.first, last: was.last });
              wed = was.wed;
              return to(w, booking, was.first, was.last);
            };
          }
          question = told ?? question;
          const story = walked.join(", ");
          const said = (await dates(w)).enquiry;
          const choices = told === null ? [] : [...new Set(told.eventDays.flatMap(each))];
          const [only] = choices;
          if (choices.length === 1 && only !== undefined && march(only) !== said) expect([story, only]).toEqual([story, wed]);
          if (said !== march(wed) && question === null) expect([story, await mark(w)]).not.toEqual([story, null]);
          if (told !== null) asked += 1;
          // The person answers with the day that the wedding is on: brought along, or right as it is.
          if (question !== null && below(2) === 0) {
            if (said !== null && said !== march(wed)) {
              const now = stands.map((one) => from(one.first, one.last)).sort((one, two) => `${one.from} ${one.to}`.localeCompare(`${two.from} ${two.to}`))
                .filter((one, index, all) => one.from !== all[index - 1]?.from || one.to !== all[index - 1]?.to);
              const answer = brought(await bring(w, w.booking.id, { eventDays: now, from: said, to: march(wed), enquiryIds: [w.enquiryId], dealIds: [w.dealId] }));
              expect([story, answer.left]).toEqual([story, []]);
              pressed += 1;
            }
            question = null;
            walked.push("answered");
          }
        }
      }
      expect([asked > 30, pressed > 7]).toEqual([true, true]);
    }, 60_000);
  });

  it("leaves the page the client reads as it was", async () => {
    const w = await wedding();
    const { body } = await call("POST", `/proposals/${w.proposalId}/share-token`, w.people.staff.headers, {});
    const token = (body.data as { shareToken?: string; token?: string } | undefined)?.shareToken ?? (body.data as { token?: string } | undefined)?.token;
    const page = async (): Promise<unknown> => (await call("GET", `/proposal-share/${String(token)}`, {})).body.data;
    const before = await page();
    expect(before).toMatchObject({ facts: { eventDate: SATURDAY } });
    await move(w, w.booking, FRIDAY);
    await bring(w, w.booking.id, both(w));
    expect(await page()).toEqual(before);
  });

  /** Another person's change, made but not yet kept, while `during` begins; kept, after what else it does, once a route's connection waits for it. */
  async function asItLands<T>(change: (theirs: PoolClient) => Promise<unknown>, during: () => Promise<T>, more?: (theirs: PoolClient) => Promise<unknown>): Promise<{ readonly answer: T; readonly waited: boolean }> {
    const theirs = await pool.connect();
    try {
      await theirs.query("BEGIN");
      await change(theirs);
      const answer = during();
      answer.catch(() => undefined);
      let waited = false;
      for (let tries = 0; tries < 60 && !waited; tries += 1) {
        await new Promise((resolve) => { setTimeout(resolve, 50); });
        const { rows } = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [applicationName]);
        waited = (rows[0]?.n ?? 0) > 0;
      }
      await more?.(theirs);
      await theirs.query("COMMIT");
      return { answer: await answer, waited };
    } finally {
      theirs.release();
    }
  }
});
