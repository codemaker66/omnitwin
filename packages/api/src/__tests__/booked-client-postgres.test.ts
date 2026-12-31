import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BookingReadinessSchema, CONFIRM_TELLS_OTHERWISE, DecisionEmailSchema, DiaryCommandSchema, VENUE_ACCESS_ENQUIRY_TYPE, clientToTell,
  type BookingClient, type ClientToTell, type DecisionEmail,
} from "@omnitwin/types";
import * as schema from "../db/schema.js";
import type * as BookedLetter from "../services/booked-letter.js";
import { bookingRoutes } from "../routes/bookings.js";
import { enquiryRoutes } from "../routes/enquiries.js";
import { enquiryRepliesRoutes } from "../routes/enquiry-replies.js";
import { SETTLED_NOTE, tellBooked } from "../services/booked-client.js";
import { executeDiaryCommand, realDiaryCommandDeps } from "../services/diary-commands.js";
import { __resetResendClientForTests } from "../services/email.js";
import { NOT_BEGUN } from "../services/email-standing.js";
import { untoldEnquiries } from "../services/enquiry-decision-email.js";
import { insertBoundBookings } from "../services/event-binding.js";

// ---------------------------------------------------------------------------
// Confirming a booking tells its client and settles their enquiry, through the
// real routes on migrated PostgreSQL with the real email service. The email
// provider's client is a stand-in that keeps the provider's promise about
// keys, so `inbox` is what clients would find.
//
//   - one letter, never two: where confirming it decides the enquiry it is the
//     decision's own, and otherwise one of the booking's own;
//   - nobody is written to twice, for a booking that is no enquiry's, or where
//     the enquiry was declined or withdrawn; and whoever is about to confirm
//     one is told first who hears of it, or why nobody does;
//   - a letter that did not go is seen, and sent again, at the enquiry.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

interface ProviderMessage { readonly to: string; readonly subject: string; readonly html: string }
type ProviderAnswer = { readonly data: { readonly id: string } | null; readonly error: { readonly name: string; readonly statusCode: number; readonly message: string } | null };
type ProviderSend = (message: ProviderMessage, options?: { readonly idempotencyKey?: string }) => Promise<ProviderAnswer>;

const provider = vi.hoisted(() => ({ send: vi.fn<ProviderSend>() }));
vi.mock("resend", () => ({
  Resend: class {
    readonly emails = { send: provider.send };
  },
}));

// What happens between an email's key being read and its rooms: once, where a case sets it.
const between = vi.hoisted(() => ({ then: null as (() => Promise<void>) | null }));
vi.mock("../services/booked-letter.js", async (original) => {
  const real = await original<typeof BookedLetter>();
  return {
    ...real,
    confirmedRooms: async (...asked: Parameters<typeof BookedLetter.confirmedRooms>) => {
      const then = between.then;
      between.then = null;
      await then?.();
      return real.confirmedRooms(...asked);
    },
  };
});

const inbox: (ProviderMessage & { readonly key: string | null })[] = [];
const taken = new Map<string, string>();
const takes: ProviderSend = (message, options) => {
  const key = options?.idempotencyKey ?? null;
  const before = key === null ? undefined : taken.get(key);
  if (before !== undefined) return Promise.resolve({ data: { id: before }, error: null });
  const id = `test-only-${randomUUID()}`;
  if (key !== null) taken.set(key, id);
  inbox.push({ to: message.to, subject: message.subject, html: message.html, key });
  return Promise.resolve({ data: { id }, error: null });
};
const refuses: ProviderSend = () => Promise.resolve({ data: null, error: { name: "daily_quota_exceeded", statusCode: 429, message: "TEST ONLY: refused" } });

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Booked client tests require the explicit disposable platform database");
  }
}

const SET_HERE = ["RESEND_API_KEY", "EMAIL_FROM", "EMAIL_REPLY_TO"] as const;
const DAY = 24 * 3_600_000;
/** Saturday 18 September 2027, 12 noon to midnight in Glasgow. */
const SATURDAY = { startsAt: new Date("2027-09-18T11:00:00.000Z"), endsAt: new Date("2027-09-18T23:00:00.000Z") };
/** The evening before, 18:00 to 23:00. */
const FRIDAY = { startsAt: new Date("2027-09-17T17:00:00.000Z"), endsAt: new Date("2027-09-17T22:00:00.000Z") };

describe.skipIf(target === undefined)("a confirmed booking and its client, on the migrated disposable database", { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let server: FastifyInstance;
  let hall = "";
  let saloon = "";
  const venueId = randomUUID();
  const run = randomUUID().slice(0, 8);
  const saved = new Map(SET_HERE.map((name) => [name, process.env[name]]));
  const people = { staff: randomUUID(), hallkeeper: randomUUID(), sales: randomUUID() } as const;
  type Who = keyof typeof people;

  const bearer = (who: Who): { authorization: string } =>
    ({ authorization: `Bearer ${JSON.stringify({ id: people[who], role: who, venueId, platformRole: "none", email: `${who}.${run}@example.test` })}` });

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, max: 6, options: "-c statement_timeout=30000 -c lock_timeout=20000" });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    db = drizzle(pool, { schema });
    await db.insert(schema.venues).values({ id: venueId, name: "TEST ONLY Booked Hall", slug: `booked-${venueId}`, address: "Disposable fixture" });
    const rooms = await db.insert(schema.spaces).values(["Grand Hall", "Saloon"].map((name, index) => ({
      venueId, name, slug: `room-${String(index)}-${run}`, widthM: "20", lengthM: "10", heightM: "6", floorPlanOutline: [], sortOrder: index,
    }))).returning({ id: schema.spaces.id });
    [hall, saloon] = [rooms[0]?.id ?? "", rooms[1]?.id ?? ""];
    await db.insert(schema.users).values(Object.entries(people).map(([role, id]) => ({ id, role, venueId, name: `Booked ${role}`, email: `${role}.${run}@example.test` })));
    server = Fastify();
    await server.register(bookingRoutes, { db, prefix: "/bookings" });
    await server.register(enquiryRoutes, { db, prefix: "/enquiries" });
    await server.register(enquiryRepliesRoutes, { db, prefix: "/enquiries" });
    await server.ready();
  }, 120_000);

  beforeEach(() => {
    inbox.length = 0;
    taken.clear();
    between.then = null;
    provider.send.mockReset();
    provider.send.mockImplementation(takes);
    // A test value: the provider's client above is a stand-in, so nothing leaves the process.
    process.env["RESEND_API_KEY"] = "re_test_only_not_a_key";
    process.env["EMAIL_FROM"] = "Booked Hall <events@example.test>";
    process.env["EMAIL_REPLY_TO"] = "answers@example.test";
    __resetResendClientForTests();
  });

  afterAll(async () => {
    for (const [name, value] of saved) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
    __resetResendClientForTests();
    await server?.close();
    await pool?.end();
  });

  interface Asked { readonly id: string; readonly email: string }
  let asked = 0;
  async function enquiry(of: Partial<typeof schema.enquiries.$inferInsert> = {}): Promise<Asked> {
    asked += 1;
    const email = `isla.${String(asked)}.${run}@example.test`;
    const [row] = await db.insert(schema.enquiries).values({
      venueId, spaceId: hall, state: "submitted", name: "Isla Brannan", email, eventType: "wedding", preferredDate: "2027-09-18", roomChosen: true, source: "website", ...of,
    }).returning({ id: schema.enquiries.id });
    if (row === undefined) throw new Error("Enquiry fixture missing");
    return { id: row.id, email };
  }

  // The rooms are shared by every case, so each case has a week of its own.
  let week = 0;
  beforeEach(() => { week += 1; });
  const thisWeek = (at: { readonly startsAt: Date; readonly endsAt: Date }) =>
    ({ startsAt: new Date(at.startsAt.getTime() + week * 364 * DAY), endsAt: new Date(at.endsAt.getTime() + week * 364 * DAY) });

  async function hold(of: Partial<typeof schema.bookings.$inferInsert> = {}): Promise<string> {
    const at = thisWeek(SATURDAY);
    const [row] = await insertBoundBookings(db, [{
      venueId, spaceId: hall, kind: "hold", title: "Isla Brannan \u2014 Wedding", rank: 1, ...at, ownerUserId: people.staff,
      decisionAt: new Date(at.startsAt.getTime() - 60 * DAY), nextAction: "Call the client.", nextActionDueAt: new Date(at.startsAt.getTime() - 70 * DAY), ...of,
    }]);
    if (row === undefined) throw new Error("Booking fixture missing");
    return row.id;
  }

  const move = (bookingId: string, toState: string, more: Record<string, unknown> = {}): Promise<LightMyRequestResponse> => server.inject({
    method: "POST", url: `/bookings/${bookingId}/transition`, headers: { ...bearer("staff"), "idempotency-key": randomUUID() }, payload: { toState, ...more },
  });
  /** What a page says beside Confirm as it stands now. */
  async function said(bookingId: string): Promise<{ readonly tellClient?: ClientToTell }> {
    const client = await clientOf(bookingId);
    const tellClient = client === undefined ? null : clientToTell(client);
    return tellClient === null ? {} : { tellClient };
  }
  /** Pressed on a page that said whom it emails, as the Diary's does, unless told otherwise. */
  async function confirm(bookingId: string, more?: Record<string, unknown>): Promise<void> {
    const res = await move(bookingId, "ink", more ?? await said(bookingId));
    expect(res.statusCode, res.body).toBe(200);
  }

  async function clientOf(bookingId: string, who: Who = "staff"): Promise<BookingClient | undefined> {
    const res = await server.inject({ method: "GET", url: `/bookings/${bookingId}/readiness`, headers: bearer(who) });
    expect(res.statusCode, res.body).toBe(200);
    return BookingReadinessSchema.parse(res.json<{ data: unknown }>().data).client;
  }

  async function decisionEmail(enquiryId: string, method: "GET" | "POST" = "GET"): Promise<DecisionEmail> {
    const res = await server.inject({ method, url: `/enquiries/${enquiryId}/decision-email`, headers: bearer("staff") });
    expect(res.statusCode, res.body).toBe(200);
    return DecisionEmailSchema.strict().parse(res.json<{ data: unknown }>().data);
  }

  async function decide(enquiryId: string, status: string): Promise<void> {
    const res = await server.inject({ method: "POST", url: `/enquiries/${enquiryId}/transition`, headers: bearer("staff"), payload: { status } });
    expect(res.statusCode, res.body).toBe(200);
  }

  async function stands(enquiryId: string) {
    const { rows } = await pool.query<{ state: string; event: string | null; channel: string | null; by: string | null }>(
      "SELECT state, event_id AS event, first_response_channel AS channel, first_response_by AS by FROM enquiries WHERE id = $1", [enquiryId]);
    const { rows: steps } = await pool.query<{ from: string; to: string; by: string; note: string | null }>(
      "SELECT from_status AS \"from\", to_status AS \"to\", changed_by AS by, note FROM enquiry_status_history WHERE enquiry_id = $1 ORDER BY created_at", [enquiryId]);
    return { ...rows[0], steps };
  }
  async function records(enquiryId: string): Promise<{ key: string; status: string; subject: string; error: string | null }[]> {
    const { rows } = await pool.query<{ key: string; status: string; subject: string; error: string | null }>(
      "SELECT replace(idempotency_key, $1, '(id)') AS key, status, subject, last_error AS error FROM email_sends WHERE idempotency_key LIKE '%' || $1 || '%' ORDER BY created_at", [enquiryId]);
    return rows;
  }
  /** The letters are sent beside the answer, so they are waited for; then a moment more, for one that should not have been. */
  async function arrived(count: number): Promise<void> {
    await vi.waitFor(() => { expect(inbox).toHaveLength(count); }, 15_000);
    await new Promise((resolve) => { setTimeout(resolve, 300); });
    expect(inbox).toHaveLength(count);
  }
  async function settled(enquiryId: string): Promise<void> {
    await vi.waitFor(async () => { expect((await records(enquiryId)).filter(({ status, error }) => status === "pending" || error === NOT_BEGUN)).toEqual([]); }, 15_000);
  }

  describe("an enquiry that nobody had decided", () => {
    it.each(["submitted", "under_review"])("is approved with the confirmation, and its client gets one letter, with the room, the day and the hours (from %s)", async (state) => {
      const one = await enquiry({ state });
      const booking = await hold({ enquiryId: one.id });
      expect(await clientOf(booking)).toEqual({ enquiryId: one.id, name: "Isla Brannan", address: one.email, phone: null, settles: true, unsent: null, email: null });
      expect(await decisionEmail(one.id)).toMatchObject({ decision: null, email: null });
      await arrived(0);

      await confirm(booking);
      await arrived(1);
      await settled(one.id);

      const [letter] = inbox;
      const year = String(2027 + week);
      expect(letter).toMatchObject({ to: one.email, key: `enquiry-approved:${one.id}` });
      expect(letter?.subject).toMatch(new RegExp(`^You are booked: the Grand Hall, Saturday \\d+ September ${year}$`, "u"));
      const words = letter?.html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ") ?? "";
      for (const said of ["Dear Isla,", "Your wedding at TEST ONLY Booked Hall is booked.", "The Grand Hall", "12 noon to midnight"]) expect(words.toLowerCase()).toContain(said.toLowerCase());
      expect(await stands(one.id)).toMatchObject({
        state: "approved", channel: "decision", by: people.staff,
        event: expect.any(String) as string,
        steps: [{ from: state, to: "approved", by: people.staff, note: SETTLED_NOTE }],
      });
      expect(await decisionEmail(one.id)).toMatchObject({ decision: "approved", booked: true, email: { state: "sent", canSendAgain: false } });
      expect(await clientOf(booking)).toMatchObject({ enquiryId: one.id, settles: false, unsent: null, email: { state: "sent", sentAt: expect.any(String) as string } });
      expect(await untoldEnquiries(db, venueId)).not.toContain(one.id);
    });

    // The planner's own ribbon, and a page open since before this: nobody is emailed whom the person was not told of.
    it("is left as it was by a press that says nothing of it, and its approval then says that they are booked", async () => {
      const one = await enquiry({ state: "under_review" });
      const booking = await hold({ enquiryId: one.id });
      await confirm(booking, {});
      await arrived(0);
      expect(await stands(one.id)).toMatchObject({ state: "under_review", steps: [] });
      expect(await records(one.id)).toEqual([]);
      // What is left to do is said of the booking, with the enquiry where it is done.
      expect(await clientOf(booking)).toMatchObject({ enquiryId: one.id, settles: true, unsent: null, email: null });
      await decide(one.id, "approved");
      await arrived(1);
      expect(inbox[0]?.subject).toMatch(/^You are booked: the Grand Hall, /u);
      expect(await clientOf(booking)).toMatchObject({ settles: false, email: { state: "sent" } });
    });

    it("is told of nothing but a confirmation", async () => {
      const booking = await hold({ enquiryId: (await enquiry()).id });
      const refused = await move(booking, "released", await said(booking));
      expect([refused.statusCode, refused.json<{ code: string }>().code]).toEqual([400, "VALIDATION_ERROR"]);
      await arrived(0);
    });

    it("is settled by a booking of its event, where that was made from no enquiry", async () => {
      const booking = await hold();
      const { rows: [event] } = await pool.query<{ id: string }>("SELECT event_id AS id FROM bookings WHERE id = $1", [booking]);
      const one = await enquiry({ eventId: event?.id });
      expect(await clientOf(booking)).toMatchObject({ enquiryId: one.id, settles: true, unsent: null });
      await confirm(booking);
      await arrived(1);
      expect(await stands(one.id)).toMatchObject({ state: "approved", event: event?.id });
    });

    it("is approved, and nobody is written to, where its client gave no address", async () => {
      const one = await enquiry({ email: null, guestPhone: " 0141 496 0000 " });
      const booking = await hold({ enquiryId: one.id });
      expect(await clientOf(booking)).toEqual({ enquiryId: one.id, name: "Isla Brannan", address: null, phone: "0141 496 0000", settles: true, unsent: "no_address", email: null });
      await confirm(booking);
      await arrived(0);
      expect(await stands(one.id)).toMatchObject({ state: "approved" });
      expect(await records(one.id)).toEqual([]);
      expect(await clientOf(booking)).toMatchObject({ settles: false, unsent: "no_address", email: null });
    });

    it("is approved, and nobody is written to, where it is a sample", async () => {
      const one = await enquiry({ fixtureSource: "TEST ONLY" });
      const booking = await hold({ enquiryId: one.id });
      expect(await clientOf(booking)).toMatchObject({ settles: true, unsent: "sample" });
      await confirm(booking);
      await arrived(0);
      expect(await stands(one.id)).toMatchObject({ state: "approved" });
      expect(await untoldEnquiries(db, venueId)).not.toContain(one.id);
    });
  });

  describe("a client who had been told of the approval before", () => {
    async function approved(): Promise<Asked> {
      const one = await enquiry({ state: "under_review" });
      await decide(one.id, "approved");
      await arrived(1);
      expect(inbox[0]).toMatchObject({ to: one.email, key: `enquiry-approved:${one.id}`, subject: expect.stringMatching(/^Your enquiry/u) as string });
      expect(await decisionEmail(one.id)).toMatchObject({ booked: false, email: { state: "sent" } });
      return one;
    }

    it("gets a letter of the booking's own, and the enquiry is not decided again", async () => {
      const one = await approved();
      const booking = await hold({ enquiryId: one.id });
      expect(await clientOf(booking)).toMatchObject({ settles: false, unsent: null });
      await confirm(booking);
      await arrived(2);
      expect(inbox[1]).toMatchObject({ to: one.email, key: `enquiry-booked:${one.id}:${booking}`, subject: expect.stringMatching(/^You are booked: the Grand Hall, Saturday/u) as string });
      expect((await stands(one.id)).steps).toHaveLength(1);
      expect(await decisionEmail(one.id)).toMatchObject({ booked: true, email: { state: "sent" } });
    });

    it("is said not to have been emailed by a press that said nothing of them", async () => {
      const one = await approved();
      const booking = await hold({ enquiryId: one.id });
      await confirm(booking, {});
      await arrived(1);
      expect(await clientOf(booking)).toMatchObject({ enquiryId: one.id, settles: false, unsent: "confirmed_before", email: null });
    });

    it("gets one letter where the booking is confirmed while the approval is on its way", async () => {
      const one = await enquiry({ state: "under_review" });
      const booking = await hold({ enquiryId: one.id });
      let confirmed = false;
      between.then = async () => { await confirm(booking); confirmed = true; };
      await decide(one.id, "approved");
      await arrived(1);
      expect(confirmed).toBe(true);
      expect(inbox[0]).toMatchObject({ key: `enquiry-booked:${one.id}:${booking}`, subject: expect.stringMatching(/^You are booked: /u) as string });
      expect(await decisionEmail(one.id)).toMatchObject({ booked: true, bookedNow: true, email: { state: "sent" } });
    });

    it("is told of a second room as well, in a letter that names both", async () => {
      const one = await approved();
      const [first, second] = [await hold({ enquiryId: one.id }), await hold({ enquiryId: one.id, spaceId: saloon, ...thisWeek(FRIDAY) })];
      await confirm(first);
      await arrived(2);
      await confirm(second);
      await arrived(3);
      expect(inbox[2]?.subject).toBe("You are booked at TEST ONLY Booked Hall on 2 dates");
      for (const said of ["The Grand Hall", "The Saloon", "18:00 to 23:00"]) expect(inbox[2]?.html).toContain(said);
      expect(await clientOf(first)).toMatchObject({ email: { state: "sent" } });
    });

    it("is not written to again when it is called off and confirmed a second time, or moved", async () => {
      const one = await approved();
      const booking = await hold({ enquiryId: one.id });
      await confirm(booking);
      await arrived(2);
      // The override is the administrator's: as they put one back.
      await pool.query("UPDATE bookings SET kind = 'hold', rank = 1 WHERE id = $1", [booking]);
      expect(await clientOf(booking)).toMatchObject({ settles: false, unsent: "confirmed_before" });
      await confirm(booking);
      const later = thisWeek({ startsAt: new Date(SATURDAY.startsAt.getTime() + 3_600_000), endsAt: SATURDAY.endsAt });
      const moved = await server.inject({ method: "PATCH", url: `/bookings/${booking}`, headers: bearer("staff"), payload: { startsAt: later.startsAt.toISOString(), endsAt: later.endsAt.toISOString() } });
      expect(moved.statusCode, moved.body).toBe(200);
      await arrived(2);
    });
  });

  describe("nobody is written to, and nothing is decided", () => {
    it.each([
      ["declined", "rejected"],
      ["withdrawn", "withdrawn"],
    ] as const)("where the enquiry was %s", async (unsent, state) => {
      const one = await enquiry({ state });
      const booking = await hold({ enquiryId: one.id });
      expect(await clientOf(booking)).toMatchObject({ enquiryId: one.id, settles: false, unsent });
      await confirm(booking);
      await arrived(0);
      expect(await stands(one.id)).toMatchObject({ state, steps: [] });
      expect(await records(one.id)).toEqual([]);
    });

    it("where the booking is no enquiry's, or only that of somebody asking for an account", async () => {
      const alone = await hold();
      expect(await clientOf(alone)).toEqual({ enquiryId: null, name: null, address: null, phone: null, settles: false, unsent: "no_enquiry", email: null });
      await confirm(alone);
      const { rows: [event] } = await pool.query<{ id: string }>("SELECT event_id AS id FROM bookings WHERE id = $1", [alone]);
      await enquiry({ eventId: event?.id, eventType: VENUE_ACCESS_ENQUIRY_TYPE });
      const second = await hold({ spaceId: saloon, eventId: event?.id });
      expect(await clientOf(second)).toMatchObject({ enquiryId: null, unsent: "no_enquiry" });
      await confirm(second);
      await arrived(0);
    });

    it("where its event has two open enquiries; and the one that is not closed is taken of two", async () => {
      const booking = await hold();
      const { rows: [event] } = await pool.query<{ id: string }>("SELECT event_id AS id FROM bookings WHERE id = $1", [booking]);
      const [one, other] = [await enquiry({ eventId: event?.id }), await enquiry({ eventId: event?.id })];
      expect(await clientOf(booking)).toMatchObject({ enquiryId: null, unsent: "several_enquiries" });
      await pool.query("UPDATE enquiries SET state = 'withdrawn' WHERE id = $1", [other.id]);
      expect(await clientOf(booking)).toMatchObject({ enquiryId: one.id, unsent: null });
    });

    it("where its event has two open enquiries, and approving either says nothing of a booking that is neither's", async () => {
      const booking = await hold();
      const { rows: [event] } = await pool.query<{ id: string }>("SELECT event_id AS id FROM bookings WHERE id = $1", [booking]);
      const [one, other] = [await enquiry({ eventId: event?.id, state: "under_review" }), await enquiry({ eventId: event?.id, state: "under_review" })];
      await confirm(booking);
      expect(await clientOf(booking)).toMatchObject({ enquiryId: null, unsent: "several_enquiries" });
      await arrived(0);
      await decide(one.id, "approved");
      await arrived(1);
      expect(inbox[0]).toMatchObject({ to: one.email, subject: expect.stringMatching(/^Your enquiry/u) as string });
      const stood = await decisionEmail(one.id);
      expect(stood).toMatchObject({ booked: false });
      // It may be theirs, so nor is it said that they have none.
      expect(stood).not.toHaveProperty("bookedNow");
      const listed = async (id: string): Promise<string[]> => (await server.inject({ method: "GET", url: `/bookings?enquiryId=${id}`, headers: bearer("staff") }))
        .json<{ data: { id: string }[] }>().data.map((row) => row.id);
      expect([await listed(one.id), await listed(other.id)]).toEqual([[], []]);
      // Once the other is closed it is this one's, and never the closed one's.
      await decide(other.id, "rejected");
      expect([await listed(one.id), await listed(other.id)]).toEqual([[booking], []]);
      expect(await decisionEmail(one.id)).toMatchObject({ booked: false, bookedNow: true, email: { state: "sent" } });
    });

    it("where its day has gone", async () => {
      const one = await enquiry();
      const booking = await hold({ enquiryId: one.id, startsAt: new Date(Date.now() - week * 2 * DAY - DAY), endsAt: new Date(Date.now() - week * 2 * DAY - DAY / 2) });
      expect(await clientOf(booking)).toMatchObject({ settles: false, unsent: "over" });
      await confirm(booking);
      await arrived(0);
      expect(await stands(one.id)).toMatchObject({ state: "submitted" });
    });
  });

  describe("a booking made from no enquiry, once its client was told of it", () => {
    const eventOf = async (booking: string): Promise<string | undefined> =>
      (await pool.query<{ id: string }>("SELECT event_id AS id FROM bookings WHERE id = $1", [booking])).rows[0]?.id;
    const listed = async (id: string): Promise<string[]> => (await server.inject({ method: "GET", url: `/bookings?enquiryId=${id}`, headers: bearer("staff") }))
      .json<{ data: { id: string }[] }>().data.map((row) => row.id);
    /** Whose it is, from the booking's side and from both enquiries'. */
    async function isWholly(booking: string, one: Asked, other: Asked): Promise<void> {
      expect(await clientOf(booking)).toMatchObject({ enquiryId: one.id, email: { state: "sent" } });
      expect(await decisionEmail(one.id)).toMatchObject({ booked: true, bookedNow: true });
      expect([await listed(one.id), await listed(other.id)]).toEqual([[booking], []]);
      // The other's approval says nothing of it.
      inbox.length = 0;
      await decide(other.id, "approved");
      await arrived(1);
      expect(inbox[0]).toMatchObject({ to: other.email, subject: expect.stringMatching(/^Your enquiry/u) as string });
      expect(await decisionEmail(other.id)).toMatchObject({ booked: false, bookedNow: false });
      expect(await clientOf(booking)).toMatchObject({ enquiryId: one.id, email: { state: "sent" } });
    }

    it.each([["submitted", 1], ["approved", 1]])("stays theirs when somebody else writes in to its event (from %s)", async (state, letters) => {
      const booking = await hold();
      const eventId = await eventOf(booking);
      const one = await enquiry({ eventId, state });
      await confirm(booking);
      await arrived(letters);
      await settled(one.id);
      await isWholly(booking, one, await enquiry({ eventId, state: "under_review" }));
    });

    it("stays theirs beside an enquiry that is older, and came to the event later", async () => {
      const other = await enquiry({ state: "under_review" });
      const booking = await hold();
      const eventId = await eventOf(booking);
      const one = await enquiry({ eventId });
      await confirm(booking);
      await arrived(1);
      await settled(one.id);
      await pool.query("UPDATE enquiries SET event_id = $2 WHERE id = $1", [other.id, eventId]);
      await isWholly(booking, one, other);
    });

    it("stays theirs where it was their approval that told them of it", async () => {
      const booking = await hold();
      const eventId = await eventOf(booking);
      const one = await enquiry({ eventId, state: "under_review" });
      await confirm(booking, {});
      await decide(one.id, "approved");
      await arrived(1);
      await settled(one.id);
      await isWholly(booking, one, await enquiry({ eventId, state: "under_review" }));
    });

    it("is not said to be gone where nobody can tell whose it is any more", async () => {
      // Written before the approval, and joined to the event only after it.
      const other = await enquiry({ state: "under_review" });
      const booking = await hold();
      const eventId = await eventOf(booking);
      const one = await enquiry({ eventId, state: "under_review" });
      await confirm(booking, {});
      await decide(one.id, "approved");
      await arrived(1);
      await settled(one.id);
      await pool.query("UPDATE enquiries SET event_id = $2 WHERE id = $1", [other.id, eventId]);
      expect(await clientOf(booking)).toMatchObject({ enquiryId: null, unsent: "several_enquiries" });
      const stood = await decisionEmail(one.id);
      expect(stood).toMatchObject({ booked: true, email: { state: "sent" } });
      expect(stood).not.toHaveProperty("bookedNow");
      // Called off, it is nobody's to come.
      expect((await move(booking, "cancelled", { note: "TEST ONLY: called off" })).statusCode).toBe(200);
      expect(await decisionEmail(one.id)).toMatchObject({ booked: true, bookedNow: false });
    });

    it("stays theirs once they are put away, and its letter that did not go is still sent again", async () => {
      provider.send.mockImplementation(refuses);
      const booking = await hold();
      const eventId = await eventOf(booking);
      const one = await enquiry({ eventId });
      await confirm(booking);
      await settled(one.id);
      const other = await enquiry({ eventId, state: "under_review" });
      expect(await decisionEmail(one.id)).toMatchObject({ booked: true, bookedNow: true, email: { state: "not_sent", canSendAgain: true } });
      expect(await untoldEnquiries(db, venueId)).toContain(one.id);
      await decide(one.id, "archived");
      expect(await clientOf(booking)).toMatchObject({ enquiryId: one.id });
      provider.send.mockImplementation(takes);
      expect(await decisionEmail(one.id, "POST")).toMatchObject({ booked: true, email: { state: "sent" } });
      await isWholly(booking, one, other);
    });

    it("is the other's once they have withdrawn", async () => {
      const booking = await hold();
      const eventId = await eventOf(booking);
      const one = await enquiry({ eventId });
      await confirm(booking);
      await arrived(1);
      const other = await enquiry({ eventId, state: "under_review" });
      await pool.query("UPDATE enquiries SET state = 'withdrawn' WHERE id = $1", [one.id]);
      expect(await clientOf(booking)).toMatchObject({ enquiryId: other.id, settles: true, email: null });
      expect([await listed(one.id), await listed(other.id)]).toEqual([[], [booking]]);
    });
  });

  describe("a press that would do otherwise by now than was said beside it", () => {
    it.each([
      ["their address was put right", "UPDATE enquiries SET email = 'isla.new@example.test' WHERE id = $1", {}, 1],
      ["they had given no address, and it was added", "UPDATE enquiries SET email = 'isla.new@example.test' WHERE id = $1", { email: null, guestPhone: "0141 496 0000" }, 1],
      ["their enquiry was declined", "UPDATE enquiries SET state = 'rejected' WHERE id = $1", {}, 0],
    ])("is refused where %s, and nothing is saved or sent", async (_what, since, of, letters) => {
      const one = await enquiry(of);
      const booking = await hold({ enquiryId: one.id });
      const before = await said(booking);
      await pool.query(since, [one.id]);
      const stood = await stands(one.id);
      const refused = await move(booking, "ink", { ...before });
      expect([refused.statusCode, refused.json<{ code: string }>().code]).toEqual([409, CONFIRM_TELLS_OTHERWISE]);
      await arrived(0);
      expect(await stands(one.id)).toEqual(stood);
      expect(await records(one.id)).toEqual([]);
      expect((await pool.query<{ kind: string }>("SELECT kind FROM bookings WHERE id = $1", [booking])).rows).toEqual([{ kind: "hold" }]);
      // Read again, it does what is said now.
      await confirm(booking);
      await arrived(letters);
    });

    // It was said that confirming it approves them, and they are: the same person hears the same thing.
    it.each([["who gave an address", {}, 2], ["who gave none", { email: null, guestPhone: "0141 496 0000" }, 0]])("is no other press where somebody approved them meanwhile, one %s", async (_who, of, letters) => {
      const one = await enquiry({ state: "under_review", ...of });
      const booking = await hold({ enquiryId: one.id });
      const before = await said(booking);
      await decide(one.id, "approved");
      await settled(one.id);
      await confirm(booking, { ...before });
      await arrived(letters);
      expect((await stands(one.id)).steps).toHaveLength(1);
      if (letters > 0) expect(inbox[1]).toMatchObject({ to: one.email, key: `enquiry-booked:${one.id}:${booking}` });
    });

    it("is refused where a second enquiry has come to its event", async () => {
      const booking = await hold();
      const { rows: [event] } = await pool.query<{ id: string }>("SELECT event_id AS id FROM bookings WHERE id = $1", [booking]);
      const one = await enquiry({ eventId: event?.id });
      const before = await said(booking);
      expect(before.tellClient).toEqual({ enquiryId: one.id, address: one.email, settles: true });
      await enquiry({ eventId: event?.id });
      const refused = await move(booking, "ink", { ...before });
      expect(refused.json<{ code: string }>().code).toBe(CONFIRM_TELLS_OTHERWISE);
      await arrived(0);
    });
  });

  describe("a letter that does not go", () => {
    it("is seen at the enquiry and at the booking, and goes from there, once", async () => {
      const one = await enquiry();
      const booking = await hold({ enquiryId: one.id });
      provider.send.mockImplementation(refuses);
      await confirm(booking);
      await settled(one.id);
      expect(await decisionEmail(one.id)).toMatchObject({ decision: "approved", booked: true, email: { state: "not_sent", why: "service_busy", canSendAgain: true } });
      expect(await clientOf(booking)).toMatchObject({ email: { state: "not_sent", why: "service_busy" } });
      expect(await untoldEnquiries(db, venueId)).toContain(one.id);

      provider.send.mockImplementation(takes);
      expect(await decisionEmail(one.id, "POST")).toMatchObject({ booked: true, email: { state: "sent" } });
      expect(await decisionEmail(one.id, "POST")).toMatchObject({ booked: true, email: { state: "sent" } });
      await arrived(1);
      expect(inbox[0]?.subject).toMatch(/^You are booked: /u);
      expect(await untoldEnquiries(db, venueId)).not.toContain(one.id);
    });

    it("is seen where the API stopped between the confirmation and the letter, for one told before too", async () => {
      const one = await enquiry({ state: "under_review" });
      await decide(one.id, "approved");
      await arrived(1);
      const booking = await hold({ enquiryId: one.id });
      const command = DiaryCommandSchema.parse({ type: "diary.command", kind: "booking.transition", commandId: randomUUID(), bookingId: booking, payload: { toState: "ink", ...await said(booking) } });
      const actor = { id: people.staff, role: "staff", venueId, platformRole: "none" } as const;
      const { ack, changed } = await executeDiaryCommand(db, actor, venueId, command, realDiaryCommandDeps(db));
      expect(ack.outcome).toBe("applied");
      expect(changed?.tellBooked).toBe(one.id);
      // On its way, as far as anybody can tell so soon; not sent, once that is long enough.
      expect(await decisionEmail(one.id)).toMatchObject({ booked: true, email: { state: "going", canSendAgain: false } });
      expect(await untoldEnquiries(db, venueId)).not.toContain(one.id);
      await pool.query("UPDATE email_sends SET updated_at = now() - interval '1 hour' WHERE idempotency_key = $1", [`enquiry-booked:${one.id}:${booking}`]);
      expect(await decisionEmail(one.id)).toMatchObject({ booked: true, email: { state: "not_sent", canSendAgain: true } });
      expect(await clientOf(booking)).toMatchObject({ email: { state: "not_sent" } });
      expect(await untoldEnquiries(db, venueId)).toContain(one.id);

      // The transport sends it: the live channel's own call.
      tellBooked(db, server.log, changed?.tellBooked);
      await arrived(2);
      await settled(one.id);
      expect(await clientOf(booking)).toMatchObject({ email: { state: "sent" } });
      // The same command again changes nothing, so it tells nobody.
      expect((await executeDiaryCommand(db, actor, venueId, command, realDiaryCommandDeps(db))).changed).toBeNull();
    });

    it("does not go for a booking called off, or moved, before it was sent", async () => {
      const one = await enquiry({ state: "under_review" });
      await decide(one.id, "approved");
      await arrived(1);
      const booking = await hold({ enquiryId: one.id });
      provider.send.mockImplementation(refuses);
      await confirm(booking);
      await settled(one.id);
      expect(await decisionEmail(one.id)).toMatchObject({ booked: true, email: { state: "not_sent" } });
      const off = await move(booking, "cancelled", { note: "TEST ONLY: they changed their minds" });
      expect(off.statusCode, off.body).toBe(200);
      provider.send.mockImplementation(takes);
      // What stands is the approval, and that was sent.
      expect(await decisionEmail(one.id)).toMatchObject({ decision: "approved", booked: false, email: { state: "sent" } });
      expect(await decisionEmail(one.id, "POST")).toMatchObject({ booked: false, email: { state: "sent" } });
      await arrived(1);
      expect(await untoldEnquiries(db, venueId)).not.toContain(one.id);
    });

    it("does not go, and no approval in its place, where confirming it was the decision and it was called off since", async () => {
      const one = await enquiry();
      const booking = await hold({ enquiryId: one.id });
      provider.send.mockImplementation(refuses);
      await confirm(booking);
      await settled(one.id);
      expect(await decisionEmail(one.id)).toMatchObject({ booked: true, bookedNow: true, email: { state: "not_sent", canSendAgain: true } });
      expect((await move(booking, "cancelled", { note: "TEST ONLY: called off" })).statusCode).toBe(200);
      provider.send.mockImplementation(takes);
      for (const method of ["GET", "POST"] as const) {
        expect(await decisionEmail(one.id, method)).toMatchObject({ decision: "approved", booked: true, bookedNow: false, email: { state: "not_sent", canSendAgain: false } });
      }
      await arrived(0);
      // Nobody has told them anything, so it stays with whoever answers enquiries.
      expect(await untoldEnquiries(db, venueId)).toContain(one.id);
    });
  });

  it("says of one that went what has become of the booking since", async () => {
    const one = await enquiry();
    const booking = await hold({ enquiryId: one.id });
    await confirm(booking);
    await arrived(1);
    await settled(one.id);
    expect(await decisionEmail(one.id)).toMatchObject({ booked: true, bookedNow: true });
    expect((await move(booking, "cancelled", { note: "TEST ONLY: called off" })).statusCode).toBe(200);
    expect(await decisionEmail(one.id)).toMatchObject({ booked: true, bookedNow: false, email: { state: "sent" } });
  });

  it("says so too of one who had been approved before, and heard it in a letter of its own", async () => {
    const one = await enquiry({ state: "under_review" });
    await decide(one.id, "approved");
    const booking = await hold({ enquiryId: one.id });
    await confirm(booking);
    await arrived(2);
    await settled(one.id);
    expect(await decisionEmail(one.id)).toMatchObject({ booked: true, bookedNow: true, heardBooked: false });
    expect((await move(booking, "cancelled", { note: "TEST ONLY: called off" })).statusCode).toBe(200);
    expect(await decisionEmail(one.id)).toMatchObject({ booked: false, bookedNow: false, heardBooked: true, email: { state: "sent" } });
  });

  it("has told them once and for all, whatever became of an earlier email, when the booking is over", async () => {
    const one = await enquiry({ state: "under_review" });
    provider.send.mockImplementation(refuses);
    await decide(one.id, "approved");
    await settled(one.id);
    provider.send.mockImplementation(takes);
    const booking = await hold({ enquiryId: one.id });
    await confirm(booking);
    await arrived(1);
    await settled(one.id);
    expect(inbox[0]?.key).toBe(`enquiry-booked:${one.id}:${booking}`);
    await pool.query("UPDATE bookings SET starts_at = now() - $2::int * interval '9 days', ends_at = now() - $2::int * interval '9 days' + interval '6 hours' WHERE id = $1", [booking, week]);
    // Nor does the approval go to them any more: it says that nothing is booked yet.
    expect(await decisionEmail(one.id)).toMatchObject({ booked: false, bookedNow: false, heardBooked: true, email: { state: "not_sent", canSendAgain: false }, toldSince: { channel: "email" } });
    await decisionEmail(one.id, "POST");
    await arrived(1);
    expect(await untoldEnquiries(db, venueId)).not.toContain(one.id);
  });

  it("finds the letter of a test venue, whose subject says first what it is", async () => {
    const one = await enquiry();
    const booking = await hold({ enquiryId: one.id });
    await confirm(booking);
    await arrived(1);
    await settled(one.id);
    await pool.query("UPDATE email_sends SET subject = '[Test venue] ' || subject WHERE idempotency_key = $1", [`enquiry-approved:${one.id}`]);
    expect(await clientOf(booking)).toMatchObject({ email: { state: "sent" } });
    expect(await decisionEmail(one.id)).toMatchObject({ booked: true });
  });

  it("tells one client once, however many press at the same time", async () => {
    const one = await enquiry();
    const booking = await hold({ enquiryId: one.id });
    const press = await said(booking);
    const answers = await Promise.all([1, 2, 3].map(() => move(booking, "ink", { ...press })));
    expect(answers.filter((res) => res.statusCode === 200)).toHaveLength(1);
    await arrived(1);
    expect((await stands(one.id)).steps).toHaveLength(1);
  });

  it("says whom it tells only to whoever may confirm it", async () => {
    const one = await enquiry();
    const booking = await hold({ enquiryId: one.id });
    expect(await clientOf(booking, "hallkeeper")).toBeUndefined();
    expect(await clientOf(booking, "sales")).toBeUndefined();
    await db.update(schema.bookings).set({ deletedAt: new Date() }).where(eq(schema.bookings.id, booking));
  });
});
