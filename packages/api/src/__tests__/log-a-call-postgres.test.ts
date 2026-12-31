import { randomUUID } from "node:crypto";
import type { FastifyBaseLogger, LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { KNOWN_CALLERS_LIMIT, KnownCallersSchema, LoggedCallSchema, type KnownCallers, type LoggedCall } from "@omnitwin/types";
import { bookingRoutes } from "../routes/bookings.js";
import { crmRoutes } from "../routes/crm.js";
import { enquiryRoutes, writeEnquiryEdit } from "../routes/enquiries.js";
import { enquiryIntakeRoutes } from "../routes/enquiry-intake.js";
import { peopleRoutes } from "../routes/people.js";
import { contractClient } from "../services/contracts.js";
import { sendEmail, sendEmailAsync } from "../services/email.js";
import { readSpineInvariant } from "../services/event-spine-invariant.js";
import { proposalClient } from "../services/proposal-client.js";
import { openPeopleFixture, PLATFORM_TARGET, type PeopleFixture, type PeopleFixtureUser } from "./support/people-platform-fixture.js";

// ---------------------------------------------------------------------------
// A phone call kept as an enquiry (T-1024), through the route on a migrated
// database.
//
// The person at the desk presses "Log it" once, or twice, or again after an
// answer that never came: one enquiry, one person, one guest lead and one
// notice, or nothing at all. A caller who gave only a number is found by it,
// is never emailed, and is never said to have been answered by an email.
// Nobody outside the venue's own team can log a call or ask who holds a
// number, and no refusal says more than another.
//
// The email service is a stand-in, so that "nothing was sent" can be read;
// one step of the write, and the notice, can be made to fail.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const failing = vi.hoisted(() => ({ reply: false, notice: false }));

vi.mock("../services/email.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../services/email.js")>(),
  sendEmail: vi.fn<typeof import("../services/email.js").sendEmail>().mockResolvedValue(true),
  sendEmailAsync: vi.fn(),
  resolveEmailReplyTo: () => null,
}));
vi.mock("../services/enquiry-funnel.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/enquiry-funnel.js")>();
  return {
    ...actual,
    stampFirstResponse: (...args: Parameters<typeof actual.stampFirstResponse>) => (
      failing.reply ? Promise.reject(new Error("TEST ONLY: the reply could not be written")) : actual.stampFirstResponse(...args)
    ),
  };
});
vi.mock("../services/commercial-notifications.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/commercial-notifications.js")>();
  return {
    ...actual,
    notifyCommercialTeam: (...args: Parameters<typeof actual.notifyCommercialTeam>) => (
      failing.notice ? Promise.reject(new Error("TEST ONLY: the notice could not be written")) : actual.notifyCommercialTeam(...args)
    ),
  };
});

/** Every line the routes log, as it was logged. */
const logged: unknown[][] = [];
function record(...args: unknown[]): void { logged.push(args); }
const capturedLog: FastifyBaseLogger = {
  level: "info",
  fatal: record, error: record, warn: record, info: record, debug: record, trace: record, silent: record,
  child: () => capturedLog,
};

const REFUSED = { error: "Insufficient permissions", code: "FORBIDDEN" };

interface StoredEnquiry {
  readonly id: string;
  readonly venue_id: string;
  readonly space_id: string;
  readonly room_chosen: boolean;
  readonly contact_id: string | null;
  readonly user_id: string | null;
  readonly logged_by_user_id: string | null;
  readonly state: string;
  readonly source: string | null;
  readonly name: string;
  readonly email: string | null;
  readonly guest_name: string | null;
  readonly guest_email: string | null;
  readonly guest_phone: string | null;
  readonly preferred_date: string | null;
  readonly event_type: string | null;
  readonly estimated_guests: number | null;
  readonly message: string | null;
  readonly first_response_at: Date | null;
  readonly first_response_by: string | null;
  readonly first_response_channel: string | null;
}

describe.skipIf(PLATFORM_TARGET === undefined)("a phone call logged on the migrated disposable database", { timeout: 30_000 }, () => {
  let f: PeopleFixture;
  let grandHall = "";
  let saloon = "";
  let closedRoom = "";
  let otherVenuesRoom = "";
  // Guest leads name no venue, so an address is this run's own.
  const run = randomUUID().slice(0, 8);
  let rang = 0;
  /** A number nobody else in this file has rung from. */
  function newNumber(): string {
    rang += 1;
    return `07700 9${String(rang).padStart(5, "0")}`;
  }

  beforeAll(async () => {
    f = await openPeopleFixture(async (server, db) => {
      server.addHook("onRequest", (request, _reply, done) => { request.log = capturedLog; done(); });
      await server.register(enquiryIntakeRoutes, { db, prefix: "/venues" });
      await server.register(enquiryRoutes, { db, prefix: "/enquiries" });
      await server.register(crmRoutes, { db, prefix: "/crm" });
      await server.register(peopleRoutes, { db, prefix: "/people" });
      await server.register(bookingRoutes, { db, prefix: "/bookings" });
    });
    async function room(venueId: string, name: string, order: number): Promise<string> {
      const { rows } = await f.pool.query<{ id: string }>(
        `INSERT INTO spaces (venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline, sort_order)
         VALUES ($1, $2::text, lower(replace($2::text, ' ', '-')), 10, 10, 3, '[]', $3) RETURNING id`,
        [venueId, name, order],
      );
      const id = rows[0]?.id;
      if (id === undefined) throw new Error("No room was made");
      return id;
    }
    grandHall = await room(f.venueId, "Grand Hall", 0);
    saloon = await room(f.venueId, "Saloon", 1);
    closedRoom = await room(f.venueId, "Old Room", 2);
    otherVenuesRoom = await room(f.otherVenueId, "Ballroom", 0);
    await f.pool.query("UPDATE spaces SET deleted_at = now() WHERE id = $1", [closedRoom]);
  }, 120_000);

  afterAll(async () => {
    // What a call goes on to become; the fixture removes the rest, events last.
    if (f !== undefined) {
      for (const table of ["bookings", "event_link_joins", "event_link_reviews"]) {
        await f.pool.query(`DELETE FROM ${table} WHERE venue_id = ANY($1::uuid[])`, [[f.venueId, f.otherVenueId]]);
      }
    }
    await f?.close();
  }, 120_000);

  beforeEach(async () => {
    failing.reply = false;
    failing.notice = false;
    logged.length = 0;
    vi.mocked(sendEmail).mockClear();
    vi.mocked(sendEmailAsync).mockClear();
    await f.pool.query("DELETE FROM event_plan_notifications WHERE venue_id = ANY($1::uuid[])", [[f.venueId, f.otherVenueId]]);
  });

  function press(call: Record<string, unknown>, options: {
    readonly who?: PeopleFixtureUser;
    readonly key?: string | null;
    readonly venueId?: string;
  } = {}): Promise<LightMyRequestResponse> {
    const key = options.key === undefined ? randomUUID() : options.key;
    return f.server.inject({
      method: "POST",
      url: `/venues/${options.venueId ?? f.venueId}/enquiry-intake`,
      headers: { ...f.bearer(options.who ?? "staff"), ...(key === null ? {} : { "idempotency-key": key }) },
      payload: call,
    });
  }

  /** The answer to a press that logged the call, checked against its shape. */
  function loggedCall(res: LightMyRequestResponse, status: 200 | 201 = 201): LoggedCall {
    expect(res.statusCode, res.body).toBe(status);
    expect(res.headers["idempotency-replay"]).toBe(String(status === 200));
    expect(res.headers["cache-control"]).toBe("private, no-store");
    return LoggedCallSchema.strict().parse(res.json<{ data: unknown }>().data);
  }

  async function stored(enquiryId: string): Promise<StoredEnquiry> {
    const { rows } = await f.pool.query<StoredEnquiry>(
      `SELECT id, venue_id, space_id, room_chosen, contact_id, user_id, logged_by_user_id, state, source, name, email, guest_name, guest_email,
              guest_phone, to_char(preferred_date, 'YYYY-MM-DD') AS preferred_date, event_type, estimated_guests, message,
              first_response_at, first_response_by, first_response_channel
         FROM enquiries WHERE id = $1`,
      [enquiryId],
    );
    const row = rows[0];
    if (row === undefined) throw new Error("No such enquiry");
    return row;
  }

  /** How much of everything a call writes there is, at both venues. */
  async function written(): Promise<Record<string, number>> {
    const venues = [f.venueId, f.otherVenueId];
    const { rows } = await f.pool.query<Record<string, number>>(
      `SELECT (SELECT count(*)::int FROM enquiries WHERE venue_id = ANY($1::uuid[])) AS enquiries,
              (SELECT count(*)::int FROM enquiry_status_history h JOIN enquiries e ON e.id = h.enquiry_id WHERE e.venue_id = ANY($1::uuid[])) AS history,
              (SELECT count(*)::int FROM contacts WHERE venue_id = ANY($1::uuid[])) AS people,
              (SELECT count(*)::int FROM contact_points WHERE venue_id = ANY($1::uuid[])) AS points,
              (SELECT count(*)::int FROM guest_leads WHERE email LIKE $2) AS leads,
              (SELECT count(*)::int FROM events WHERE venue_id = ANY($1::uuid[])) AS events,
              (SELECT count(*)::int FROM event_plan_notifications WHERE venue_id = ANY($1::uuid[])) AS notices`,
      [venues, `%.${run}@example.test`],
    );
    return rows[0] ?? {};
  }

  /** The events an enquiry is on or was made one for, by name. */
  async function eventsOf(enquiryId: string): Promise<{ name: string; client_name: string | null }[]> {
    return (await f.pool.query<{ name: string; client_name: string | null }>(
      `SELECT ev.name, ev.client_name FROM events ev
        WHERE ev.deleted_at IS NULL AND ev.id = (SELECT q.event_id FROM enquiries q WHERE q.id = $1)`, [enquiryId],
    )).rows;
  }

  async function pointsOf(personId: string): Promise<{ kind: string; value: string; display_value: string; is_primary: boolean }[]> {
    return (await f.pool.query<{ kind: string; value: string; display_value: string; is_primary: boolean }>(
      "SELECT kind, value, display_value, is_primary FROM contact_points WHERE contact_id = $1 ORDER BY kind, value", [personId],
    )).rows;
  }

  async function lastHeardFrom(personId: string): Promise<Date | null> {
    const { rows } = await f.pool.query<{ last_contact_at: Date | null }>("SELECT last_contact_at FROM contacts WHERE id = $1", [personId]);
    return rows[0]?.last_contact_at ?? null;
  }

  interface Notice { audience_role: string; title: string; body: string; severity: string; action_path: string | null; readers: string[] }
  async function notices(venueId = f.venueId): Promise<Notice[]> {
    return (await f.pool.query<Notice>(
      `SELECT n.audience_role, n.title, n.body, n.severity, n.action_path,
              coalesce(array_agg(r.user_id::text) FILTER (WHERE r.user_id IS NOT NULL), '{}') AS readers
         FROM event_plan_notifications n LEFT JOIN event_plan_notification_reads r ON r.notification_id = n.id
        WHERE n.venue_id = $1 GROUP BY n.id ORDER BY n.audience_role`,
      [venueId],
    )).rows;
  }

  /**
   * Presses that really overlap: another connection holds the lock a press
   * takes for the caller's number while they start, and lets go only once
   * every one of them is waiting in the database, so that none has finished
   * before the others began.
   */
  async function pressTogether(lockKey: string, presses: () => readonly Promise<LightMyRequestResponse>[]): Promise<LightMyRequestResponse[]> {
    const holder = await f.pool.connect();
    let inFlight: readonly Promise<LightMyRequestResponse>[] = [];
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [lockKey]);
      inFlight = presses();
      for (let attempt = 0; ; attempt += 1) {
        await holder.query("SELECT pg_stat_clear_snapshot()");
        const { rows } = await holder.query<{ waiting: number }>(
          `SELECT count(*)::int AS waiting FROM pg_stat_activity
            WHERE application_name = current_setting('application_name') AND wait_event_type = 'Lock' AND pid <> pg_backend_pid()`,
        );
        if ((rows[0]?.waiting ?? 0) >= inFlight.length) break;
        if (attempt >= 200) throw new Error("The presses never overlapped");
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      await holder.query("COMMIT");
    } catch (error) {
      await holder.query("ROLLBACK");
      throw error;
    } finally {
      holder.release();
    }
    return Promise.all(inFlight);
  }

  describe("a caller who gave only a number", () => {
    it("is kept whole: the enquiry as said, its history, their record by the number, and the call as the venue's reply", async () => {
      const phone = newNumber();
      const sentence = `Sarah Jones, ${phone}, wedding for 80 on 14 June 2027 in the Grand Hall`;
      const answer = loggedCall(await press({
        sentence, name: " Sarah Jones ", phone, date: "2027-06-14", guests: 80, occasion: "wedding", spaceId: grandHall,
      }));
      expect(answer.answered).toBe(true);
      expect(answer.person).toMatchObject({ name: "Sarah Jones", isNew: true });

      const row = await stored(answer.enquiryId);
      expect(row).toMatchObject({
        venue_id: f.venueId, space_id: grandHall, room_chosen: true, contact_id: answer.person?.contactId, user_id: null,
        logged_by_user_id: f.users.staff, state: "submitted", source: "phone", name: "Sarah Jones", email: null,
        guest_name: "Sarah Jones", guest_email: null, guest_phone: phone, preferred_date: "2027-06-14", event_type: "wedding",
        estimated_guests: 80, message: sentence, first_response_by: f.users.staff, first_response_channel: "phone",
      });
      expect(row.first_response_at).toBeInstanceOf(Date);
      expect(await pointsOf(answer.person?.contactId ?? "")).toEqual([
        { kind: "phone", value: phone.replace(/\s/gu, ""), display_value: phone, is_primary: true },
      ]);
      const { rows: history } = await f.pool.query(
        "SELECT from_status, to_status, changed_by, note FROM enquiry_status_history WHERE enquiry_id = $1", [answer.enquiryId],
      );
      expect(history).toEqual([{ from_status: "draft", to_status: "submitted", changed_by: f.users.staff, note: "Logged from a phone call" }]);
      const { rows: leads } = await f.pool.query("SELECT 1 FROM guest_leads WHERE first_enquiry_id = $1", [answer.enquiryId]);
      expect(leads).toEqual([]);
    });

    it("tells the venue's team in the app, has the colleague who took it read already, and emails nobody", async () => {
      loggedCall(await press({ name: "Fergus Hay", phone: newNumber(), occasion: "dinner", date: "2027-02-05", spaceId: saloon }));
      const told = await notices();
      expect(told.length).toBeGreaterThan(0);
      for (const notice of told) {
        expect(notice).toMatchObject({
          title: "New enquiry by phone",
          body: "Fergus Hay enquired by phone about Saloon for a dinner on 5 February 2027. People Book staff took the call. Open Enquiries to read it.",
          severity: "info", action_path: "/dashboard?view=enquiries", readers: [f.users.staff],
        });
      }
      expect(await notices(f.otherVenueId)).toEqual([]);
      expect(sendEmail).not.toHaveBeenCalled();
      expect(sendEmailAsync).not.toHaveBeenCalled();
    });

    it("says that nobody has replied when nobody spoke to them", async () => {
      const answer = loggedCall(await press({ name: "Morven Bell", phone: newNumber(), spoke: false }));
      expect(answer.answered).toBe(false);
      expect(await stored(answer.enquiryId)).toMatchObject({ first_response_at: null, first_response_by: null, first_response_channel: null });
      const told = await notices();
      expect(told.length).toBeGreaterThan(0);
      for (const notice of told) {
        expect(notice.body).toBe("Morven Bell enquired by phone. People Book staff logged it, and no reply is recorded yet. Open Enquiries to read it.");
        expect(notice.severity).toBe("attention");
      }
    });

    it("is filed under the number when they gave no name, and under the venue's first room when they named none", async () => {
      const phone = newNumber();
      const answer = loggedCall(await press({ phone }));
      expect(await stored(answer.enquiryId)).toMatchObject({
        name: phone, guest_name: null, email: null, message: null, space_id: grandHall, room_chosen: false,
      });
      expect(answer.person).toMatchObject({ name: phone, isNew: true });
    });

    it("reads back at the desk with no address and who wrote it down, and with the press's key for nobody", async () => {
      const phone = newNumber();
      const { enquiryId } = loggedCall(await press({ name: "Catriona Orr", phone }));
      const one = await f.server.inject({ method: "GET", url: `/enquiries/${enquiryId}`, headers: f.bearer("manager") });
      expect(one.statusCode, one.body).toBe(200);
      const read = one.json<{ data: Record<string, unknown> }>().data;
      expect(read).toMatchObject({ id: enquiryId, email: null, guestEmail: null, guestPhone: phone, loggedByUserId: f.users.staff, source: "phone" });
      expect(Object.keys(read)).not.toContain("idempotencyKey");

      const list = await f.server.inject({ method: "GET", url: `/enquiries?venueId=${f.venueId}&limit=100`, headers: f.bearer("staff") });
      expect(list.statusCode, list.body).toBe(200);
      const listed = list.json<{ data: Record<string, unknown>[] }>().data.find((row) => row["id"] === enquiryId);
      expect(listed).toMatchObject({ email: null, guestPhone: phone });
      expect(Object.keys(listed ?? {})).not.toContain("idempotencyKey");
    });

    it.each([["approved"], ["rejected"]] as const)("is emailed nothing when they are %s, and no reply is recorded for it", async (status) => {
      const { enquiryId } = loggedCall(await press({ name: "Ewan Laird", phone: newNumber(), spoke: false }));
      for (const to of ["under_review", status]) {
        const res = await f.server.inject({
          method: "POST", url: `/enquiries/${enquiryId}/transition`, headers: f.bearer("manager"), payload: { status: to },
        });
        expect(res.statusCode, res.body).toBe(200);
      }
      const row = await stored(enquiryId);
      expect(row.state).toBe(status);
      expect(row.first_response_at).toBeNull();
      // An approval works the enquiry whether or not its person can be
      // emailed; a turn-down makes no event.
      expect(await eventsOf(enquiryId)).toEqual(status === "approved" ? [{ name: "Ewan Laird", client_name: "Ewan Laird" }] : []);
      expect(sendEmailAsync).not.toHaveBeenCalled();
      expect(sendEmail).not.toHaveBeenCalled();
    });
  });

  it("emails the decision to a caller who did leave an address, and records it as the reply once it has gone", async () => {
    const email = `address.${run}@example.test`;
    const { enquiryId } = loggedCall(await press({ name: "Una Reid", phone: newNumber(), email, spoke: false }));
    for (const to of ["under_review", "approved"]) {
      const res = await f.server.inject({
        method: "POST", url: `/enquiries/${enquiryId}/transition`, headers: f.bearer("manager"), payload: { status: to },
      });
      expect(res.statusCode, res.body).toBe(200);
    }
    expect(vi.mocked(sendEmail).mock.calls.map(([message]) => message.to)).toEqual([email]);
    // The stand-in has not said that it went.
    expect((await stored(enquiryId)).first_response_channel).toBeNull();
    await f.db.transaction(async (tx) => { await vi.mocked(sendEmail).mock.calls[0]?.[1].once?.whenSent(tx); });
    expect((await stored(enquiryId)).first_response_channel).toBe("decision");
  });

  describe("pressed again", () => {
    it("twice at once makes one enquiry, one person, one lead and one round of notices, and answers both alike", async () => {
      const phone = newNumber();
      const email = `twice.${run}@example.test`;
      const key = randomUUID();
      const call = { sentence: "Rang about a dinner.", name: "Isla Grant", phone, email, occasion: "dinner" };
      const before = await written();
      const answers = await pressTogether(`people-email:${f.venueId}:${email}`, () => [press(call, { key }), press(call, { key })]);
      expect(answers.map((res) => res.statusCode).sort(), answers.map((res) => res.body).join("\n")).toEqual([200, 201]);
      const [one, two] = answers.map((res) => LoggedCallSchema.parse(res.json<{ data: unknown }>().data));
      expect(one).toEqual(two);
      const after = await written();
      const added = Object.fromEntries(Object.entries(after).map(([what, count]) => [what, count - (before[what] ?? 0)]));
      expect(added).toEqual({ enquiries: 1, history: 1, people: 1, points: 2, leads: 1, events: 1, notices: (await notices()).length });
      const roles = (await notices()).map((notice) => notice.audience_role);
      expect(new Set(roles).size).toBe(roles.length);
    });

    it("after an answer that never came finds the call it made, though a colleague has worked it since", async () => {
      const key = randomUUID();
      const call = { sentence: "Wants the Saloon", name: "Gavin Muir", phone: newNumber(), spaceId: saloon };
      const first = loggedCall(await press(call, { key }));
      await f.pool.query("UPDATE enquiries SET state = 'under_review' WHERE id = $1", [first.enquiryId]);
      const before = await written();
      expect(loggedCall(await press(call, { key }), 200)).toEqual(first);
      expect(await written()).toEqual(before);
    });

    it.each([
      ["another number", { phone: "0141 496 0777" }],
      ["other words", { sentence: "Wants the Grand Hall" }],
      ["a name", { name: "Somebody Else" }],
      ["another room", { spaceId: "saloon" }],
      ["no guests", { guests: null }],
      ["another day", { date: "2027-05-02" }],
      ["another occasion", { occasion: "dinner" }],
      ["an address", { email: "added@example.test" }],
      ["a message left after all", { spoke: false }],
    ])("with %s under the same key writes nothing and names the enquiry it already made", async (_what, changed) => {
      const key = randomUUID();
      const call = { sentence: "Wants a room", name: "Rory Weir", phone: newNumber(), guests: 40, date: "2027-05-01", occasion: "wedding", spaceId: grandHall };
      const first = loggedCall(await press(call, { key }));
      const before = await written();
      const res = await press({ ...call, ...changed, ...("spaceId" in changed ? { spaceId: saloon } : {}) }, { key });
      expect(res.statusCode, res.body).toBe(409);
      expect(res.json()).toEqual({
        error: "This call is already in the list. What stands there differs from what is written here.",
        code: "IDEMPOTENCY_KEY_REUSED", enquiryId: first.enquiryId,
      });
      expect(await written()).toEqual(before);
    });

    it("of a message left is the same call once a colleague has rung them back, and another when it says somebody spoke to them", async () => {
      const key = randomUUID();
      const call = { name: "Una Craig", phone: newNumber(), spoke: false };
      const { enquiryId } = loggedCall(await press(call, { key }));
      const rungBack = await f.server.inject({
        method: "POST", url: `/enquiries/${enquiryId}/first-response`, headers: f.bearer("sales"), payload: { channel: "phone" },
      });
      expect(rungBack.statusCode, rungBack.body).toBe(200);
      expect(loggedCall(await press(call, { key }), 200)).toMatchObject({ enquiryId, answered: true });
      const corrected = await press({ ...call, spoke: true }, { key });
      expect(corrected.statusCode, corrected.body).toBe(409);
      expect(corrected.json()).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED", enquiryId });
    });

    it("by somebody else under the same key is not taken for the first person's call", async () => {
      const key = randomUUID();
      const call = { name: "Rhona Kerr", phone: newNumber() };
      loggedCall(await press(call, { key }));
      const before = await written();
      const res = await press(call, { key, who: "sales" });
      expect(res.statusCode, res.body).toBe(409);
      expect(await written()).toEqual(before);
    });

    it("at another venue under the same key is another call: neither venue meets the other's", async () => {
      const key = randomUUID();
      const call = { name: "Neil Baird", phone: newNumber() };
      const here = loggedCall(await press(call, { key }));
      const there = loggedCall(await press(call, { key, who: "otherStaff", venueId: f.otherVenueId }));
      expect(there.enquiryId).not.toBe(here.enquiryId);
      expect(there.person?.contactId).not.toBe(here.person?.contactId);
      expect((await stored(there.enquiryId)).venue_id).toBe(f.otherVenueId);
    });
  });

  describe("a caller the venue knows", () => {
    it("joins the one person who holds the number, however it is written, and adds nothing to their record", async () => {
      const aileen = await f.addPerson({ name: "Aileen Murray", emails: [`aileen.${run}@example.test`], phones: ["0141 496 0101"] });
      const before = await written();
      const answer = loggedCall(await press({ name: "A. Murray", phone: "(0141) 496-0101" }));
      expect(answer.person).toEqual({ contactId: aileen, name: "Aileen Murray", isNew: false });
      expect(await lastHeardFrom(aileen)).toBeInstanceOf(Date);
      const after = await written();
      expect([after["people"], after["points"]]).toEqual([before["people"], before["points"]]);
    });

    it("is found by the address they gave, not by a number that is somebody else's", async () => {
      const email = `callum.${run}@example.test`;
      const callum = await f.addPerson({ name: "Callum Reid", emails: [email] });
      await f.addPerson({ name: "Office line", phones: ["0141 496 0102"] });
      const answer = loggedCall(await press({ name: "Callum", phone: "0141 496 0102", email: email.toUpperCase() }));
      expect(answer.person?.contactId).toBe(callum);
    });

    it("is joined to neither of two people who share the number, and the answer says so", async () => {
      const morag = await f.addPerson({ name: "Morag Baird", phones: ["0141 496 0103"] });
      const iain = await f.addPerson({ name: "Iain Baird", phones: ["0141 4960103"] });
      const before = await written();
      const answer = loggedCall(await press({ name: "Mrs Baird", phone: "0141 496 0103" }));
      expect(answer.person).toBeNull();
      expect((await stored(answer.enquiryId)).contact_id).toBeNull();
      expect((await written())["people"]).toBe(before["people"]);
      expect([await lastHeardFrom(morag), await lastHeardFrom(iain)]).toEqual([null, null]);
    });

    it("joins the person chosen for them, whose record keeps only the number it had", async () => {
      const una = await f.addPerson({ name: "Una Shaw", phones: ["0141 496 0104"] });
      await f.addPerson({ name: "Ruaridh Shaw", phones: ["0141 496 0104"] });
      const chosen = loggedCall(await press({ name: "Una", phone: "0141 496 0104", contactId: una }));
      expect(chosen.person).toEqual({ contactId: una, name: "Una Shaw", isNew: false });
      expect(await lastHeardFrom(una)).toBeInstanceOf(Date);
      const ringsFromWork = loggedCall(await press({ name: "Una", phone: newNumber(), contactId: una }));
      expect(ringsFromWork.person?.contactId).toBe(una);
      expect((await pointsOf(una)).map((point) => point.value)).toEqual(["01414960104"]);
    });

    it("gets a record of its own when the desk says it is none of them, and theirs hear nothing of it", async () => {
      const switchboard = "0141 496 0106";
      const email = `front.desk.${run}@example.test`;
      const ailsa = await f.addPerson({ name: "Ailsa Grant", emails: [email], phones: [switchboard] });
      const byNumber = loggedCall(await press({ name: "Tom Hay", phone: switchboard, newPerson: true }));
      expect(byNumber.person).toMatchObject({ name: "Tom Hay", isNew: true });
      expect((await pointsOf(byNumber.person?.contactId ?? "")).map((point) => point.value)).toEqual(["01414960106"]);
      const byAddress = loggedCall(await press({ name: "Jean Hay", phone: newNumber(), email, newPerson: true }));
      expect(byAddress.person).toMatchObject({ name: "Jean Hay", isNew: true });
      expect(new Set([ailsa, byNumber.person?.contactId, byAddress.person?.contactId]).size).toBe(3);
      expect(await lastHeardFrom(ailsa)).toBeNull();
      // Two people hold the number now, so nobody is chosen for the next call from it.
      expect(loggedCall(await press({ name: "Reception", phone: switchboard })).person).toBeNull();
    });

    it("said to be somebody new, pressed twice at once: one enquiry and one record", async () => {
      const phone = "0141 496 0107";
      await f.addPerson({ name: "Isla Orr", phones: [phone] });
      const before = await written();
      const key = randomUUID();
      const call = { name: "Fraser Orr", phone, newPerson: true };
      const answers = await Promise.all([press(call, { key }), press(call, { key })]);
      expect(answers.map((res) => res.statusCode).sort()).toEqual([200, 201]);
      expect(answers[0]?.json()).toEqual(answers[1]?.json());
      const after = await written();
      expect([Number(after["enquiries"]), Number(after["people"])]).toEqual([Number(before["enquiries"]) + 1, Number(before["people"]) + 1]);
    });

    it("said to be somebody new only by the second press: the call is in the list, on the first one's record, and that is said to differ", async () => {
      const phone = "0141 496 0108";
      const mairi = await f.addPerson({ name: "Mairi Bell", phones: [phone] });
      const key = randomUUID();
      const first = loggedCall(await press({ name: "Mairi Bell", phone, contactId: mairi }, { key }));
      expect(first.person).toMatchObject({ contactId: mairi, isNew: false });
      const before = await written();
      const again = await press({ name: "Mairi Bell", phone, newPerson: true }, { key });
      expect(again.statusCode, again.body).toBe(409);
      expect(again.json()).toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED", enquiryId: first.enquiryId });
      expect(await written()).toEqual(before);
    });

    it("chosen, then merged, removed, or another venue's: nothing is logged and the desk is told", async () => {
      const survivor = await f.addPerson({ name: "Kept Record" });
      const merged = await f.addPerson({ name: "Merged Record" });
      const removed = await f.addPerson({ name: "Removed Record" });
      await f.pool.query("UPDATE contacts SET merged_into_id = $2 WHERE id = $1", [merged, survivor]);
      await f.pool.query("UPDATE contacts SET deleted_at = now() WHERE id = $1", [removed]);
      const elsewhere = await f.addPerson({ name: "Other Venue's Record", venueId: f.otherVenueId });
      const before = await written();
      for (const contactId of [merged, removed, elsewhere, randomUUID()]) {
        const res = await press({ name: "Somebody", phone: newNumber(), email: `chosen.${run}@example.test`, contactId });
        expect(res.statusCode, res.body).toBe(409);
        expect(res.json()).toEqual({
          error: "That person's record was merged or removed a moment ago. Nothing was logged. Look them up again.", code: "PERSON_CHANGED",
        });
      }
      expect(await written()).toEqual(before);
    });

    it("never meets another venue's person who holds the same number", async () => {
      const theirs = await f.addPerson({ name: "Other Venue's Client", phones: ["0141 496 0105"], venueId: f.otherVenueId });
      const answer = loggedCall(await press({ name: "New Here", phone: "0141 496 0105" }));
      expect(answer.person).toMatchObject({ name: "New Here", isNew: true });
      expect(answer.person?.contactId).not.toBe(theirs);
      expect(await lastHeardFrom(theirs)).toBeNull();
    });

    it("is one person when two calls from one new number are logged at once", async () => {
      const phone = newNumber();
      const [one, two] = (await pressTogether(`people-phone:${f.venueId}:${phone.replace(/\s/gu, "")}`, () => [
        press({ name: "Kirsty Lane", phone }), press({ name: "Kirsty Lane", phone }, { who: "sales" }),
      ])).map((res) => loggedCall(res));
      expect(one?.enquiryId).not.toBe(two?.enquiryId);
      expect(one?.person?.contactId).toBe(two?.person?.contactId);
      expect([one?.person?.isNew, two?.person?.isNew].filter(Boolean)).toHaveLength(1);
    });
  });

  describe("what a call goes on to become", () => {
    it("a deal with the person it joined, and one for a caller two people's number left joined to none", async () => {
      const known = loggedCall(await press({ name: "Struan Kerr", phone: newNumber(), occasion: "wedding", guests: 90 }));
      await f.addPerson({ name: "One Shares", phones: ["0141 496 0106"] });
      await f.addPerson({ name: "Two Shares", phones: ["0141 496 0106"] });
      const shared = loggedCall(await press({ name: "Third Caller", phone: "0141 496 0106", occasion: "dinner" }));
      const opened = async (enquiryId: string): Promise<{ title: string; primaryContactId: string | null }> => {
        const res = await f.server.inject({ method: "POST", url: `/crm/from-enquiry/${enquiryId}`, headers: f.bearer("staff") });
        expect(res.statusCode, res.body).toBe(201);
        return res.json<{ data: { opportunity: { title: string; primaryContactId: string | null } } }>().data.opportunity;
      };
      expect(await opened(known.enquiryId)).toMatchObject({ title: "Wedding — Struan Kerr", primaryContactId: known.person?.contactId });
      const third = await opened(shared.enquiryId);
      expect(third.title).toBe("Dinner — Third Caller");
      expect(third.primaryContactId).toBe((await stored(shared.enquiryId)).contact_id);
      expect((await pointsOf(third.primaryContactId ?? "")).map((point) => point.value)).toEqual(["01414960106"]);
    });

    it("an event of its own once somebody has answered it, in the same step, and none for a message left", async () => {
      const answered = loggedCall(await press({ name: "Mhairi Lennox", phone: newNumber(), occasion: "wedding" }));
      expect(await eventsOf(answered.enquiryId)).toEqual([{ name: "Mhairi Lennox — Wedding", client_name: "Mhairi Lennox" }]);
      const unnamed = loggedCall(await press({ phone: newNumber(), occasion: "wedding" }));
      expect(await eventsOf(unnamed.enquiryId)).toEqual([{ name: "Wedding", client_name: null }]);
      const message = loggedCall(await press({ name: "Struan Low", phone: newNumber(), occasion: "wedding", spoke: false }));
      expect(await eventsOf(message.enquiryId)).toEqual([]);
      // Nothing that must have an event is left without one, at either venue.
      for (const venueId of [f.venueId, f.otherVenueId]) {
        expect(Object.entries(await readSpineInvariant(f.db, venueId)).filter(([, count]) => count !== 0)).toEqual([]);
      }
    });

    it("the night's join names no event by the number a caller rang from, and still names one by a name", async () => {
      const phone = newNumber();
      const withExtension = `${newNumber()} ext 4`;
      const message = { occasion: "wedding", spoke: false };
      const unnamed = loggedCall(await press({ ...message, phone }));
      const spacedOtherwise = loggedCall(await press({ ...message, name: phone.replace(/\s/gu, ""), phone }));
      const extension = loggedCall(await press({ ...message, phone: withExtension }));
      const named = loggedCall(await press({ ...message, name: "Coll Munro", phone: newNumber() }));
      const logged = [unnamed, spacedOtherwise, extension, named].map((call) => call.enquiryId);
      // Worked by a release that made no event at the time: an answer stands on each, and the join finds them.
      await f.pool.query("UPDATE enquiries SET first_response_at = now(), first_response_recorded_at = now(), first_response_channel = 'phone' WHERE id = ANY($1::uuid[])", [logged]);
      await f.pool.query("SELECT * FROM spine_join_old_records()");
      expect(await eventsOf(unnamed.enquiryId)).toEqual([{ name: "Event", client_name: null }]);
      expect(await eventsOf(spacedOtherwise.enquiryId)).toEqual([{ name: "Event", client_name: null }]);
      expect(await eventsOf(extension.enquiryId)).toEqual([{ name: "Event", client_name: null }]);
      expect(await eventsOf(named.enquiryId)).toEqual([{ name: "Coll Munro", client_name: "Coll Munro" }]);
      // The join's own event, when the name on the enquiry turns out to be the number: named as the join names one with none.
      const { guest_phone: rangFrom } = await stored(named.enquiryId);
      await f.db.transaction((tx) => writeEnquiryEdit(tx, named.enquiryId, { name: rangFrom ?? "" }));
      expect(await eventsOf(named.enquiryId)).toEqual([{ name: "Event", client_name: null }]);
    });

    it("a deal from a message left, named by the occasion as its event is, and never by the number", async () => {
      const phone = newNumber();
      const { enquiryId } = loggedCall(await press({ phone, occasion: "wedding", spoke: false }));
      expect(await eventsOf(enquiryId)).toEqual([]);
      const deal = await f.server.inject({ method: "POST", url: `/crm/from-enquiry/${enquiryId}`, headers: f.bearer("staff") });
      expect(deal.statusCode, deal.body).toBe(201);
      expect(deal.json<{ data: { opportunity: { title: string } } }>().data.opportunity.title).toBe("Wedding");
      expect(await eventsOf(enquiryId)).toEqual([{ name: "Wedding", client_name: null }]);
    });

    it("an event an earlier release named by a number takes the name given since, and never a number again", async () => {
      const phone = newNumber();
      const { enquiryId } = loggedCall(await press({ phone, occasion: "wedding" }));
      const rename = (name: string): Promise<unknown> => f.db.transaction((tx) => writeEnquiryEdit(tx, enquiryId, { name }));
      // As a guest's own form was kept, whose name was their number.
      await f.pool.query("UPDATE events SET name = $2 || ' — Wedding', client_name = $2 WHERE id = (SELECT event_id FROM enquiries WHERE id = $1)", [enquiryId, phone]);
      await rename("Senga Watt");
      expect(await eventsOf(enquiryId)).toEqual([{ name: "Senga Watt — Wedding", client_name: "Senga Watt" }]);
      await rename(phone);
      expect(await eventsOf(enquiryId)).toEqual([{ name: "Wedding", client_name: null }]);
    });

    it("a hold titled by the number they rang from, whose event is named by the occasion and never by it", async () => {
      const phone = newNumber();
      const { enquiryId } = loggedCall(await press({ phone, occasion: "wedding", spaceId: saloon, spoke: false }));
      const res = await f.server.inject({
        method: "POST", url: "/bookings/from-enquiry", headers: f.bearer("staff"),
        payload: {
          enquiryId, startsAt: "2032-03-13T14:00:00.000Z", endsAt: "2032-03-13T23:00:00.000Z", rank: 1,
          decisionAt: "2032-02-01T12:00:00.000Z", ownerUserId: f.users.staff, nextAction: "Ring them back", nextActionDueAt: "2032-01-10T12:00:00.000Z",
        },
      });
      expect(res.statusCode, res.body).toBe(201);
      const hold = res.json<{ data: { title: string; eventId: string } }>().data;
      expect(hold.title).toBe(`${phone} — Wedding`);
      const { rows } = await f.pool.query("SELECT name, client_name FROM events WHERE id = $1", [hold.eventId]);
      expect(rows).toEqual([{ name: "Wedding, 13 March 2032", client_name: null }]);
    });

    it("a hold on the event the call already had, not on a second one", async () => {
      const { enquiryId } = loggedCall(await press({ name: "Lorna Speirs", phone: newNumber(), occasion: "dinner", spaceId: saloon }));
      // Read before the hold: the hold points the enquiry at whichever event it goes on.
      const before = await f.pool.query<{ event_id: string | null }>("SELECT event_id FROM enquiries WHERE id = $1", [enquiryId]);
      const madeByTheCall = before.rows[0]?.event_id ?? null;
      expect(madeByTheCall).not.toBeNull();
      const res = await f.server.inject({
        method: "POST", url: "/bookings/from-enquiry", headers: f.bearer("staff"),
        payload: {
          enquiryId, startsAt: "2032-04-10T14:00:00.000Z", endsAt: "2032-04-10T23:00:00.000Z", rank: 1,
          decisionAt: "2032-02-01T12:00:00.000Z", ownerUserId: f.users.staff, nextAction: "Ring them back", nextActionDueAt: "2032-01-10T12:00:00.000Z",
        },
      });
      expect(res.statusCode, res.body).toBe(201);
      const hold = res.json<{ data: { title: string; eventId: string } }>().data;
      expect(hold.title).toBe("Lorna Speirs — Dinner");
      expect(hold.eventId).toBe(madeByTheCall);
      const { rows } = await f.pool.query("SELECT event_id FROM enquiries WHERE id = $1", [enquiryId]);
      expect(rows).toEqual([{ event_id: hold.eventId }]);
      expect(await eventsOf(enquiryId)).toHaveLength(1);
    });

    it("a proposal addressed by their name, when they gave one, and never by their number", async () => {
      const named = loggedCall(await press({ name: "Beathan Low", phone: newNumber() }));
      const unnamed = loggedCall(await press({ phone: newNumber() }));
      const addressedTo = (enquiryId: string): ReturnType<typeof proposalClient> =>
        proposalClient(f.db, { venueId: f.venueId, opportunityId: null, enquiryId });
      expect(await addressedTo(named.enquiryId)).toEqual({ recordId: named.enquiryId, name: "Beathan Low", email: null });
      expect(await addressedTo(unnamed.enquiryId)).toEqual({ recordId: unnamed.enquiryId, name: null, email: null });
      const deal = await f.server.inject({ method: "POST", url: `/crm/from-enquiry/${unnamed.enquiryId}`, headers: f.bearer("staff") });
      expect(deal.statusCode, deal.body).toBe(201);
      const opportunityId = deal.json<{ data: { opportunity: { id: string } } }>().data.opportunity.id;
      const throughTheDeal = (): ReturnType<typeof proposalClient> => proposalClient(f.db, { venueId: f.venueId, opportunityId, enquiryId: null });
      const personId = (await stored(unnamed.enquiryId)).contact_id ?? "";
      expect(await throughTheDeal()).toEqual({ recordId: personId, name: null, email: null });
      // An address added to their record since: only now can they have a contract, and it is made out to the address.
      const address = `contract.${run}@example.test`;
      const added = await f.server.inject({
        method: "POST", url: `/people/${personId}/contact-points`, headers: f.bearer("staff"), payload: { kind: "email", value: address },
      });
      expect(added.statusCode, added.body).toBe(201);
      expect(await throughTheDeal()).toEqual({ recordId: personId, name: null, email: address });
      expect(contractClient(await throughTheDeal(), null)).toEqual({ name: address, email: address });
      // Another main number on their record: the first one is still no name.
      const anotherNumber = newNumber();
      const other = await f.server.inject({
        method: "POST", url: `/people/${personId}/contact-points`, headers: f.bearer("staff"), payload: { kind: "phone", value: anotherNumber, isPrimary: true },
      });
      expect(other.statusCode, other.body).toBe(201);
      expect((await f.pool.query<{ phone: string | null }>("SELECT phone FROM contacts WHERE id = $1", [personId])).rows).toEqual([{ phone: anotherNumber }]);
      expect(await throughTheDeal()).toEqual({ recordId: personId, name: null, email: address });
      // The same when the address was put on the enquiry itself; a name they gave stays theirs.
      for (const [{ enquiryId }, name] of [[unnamed, null], [named, "Beathan Low"]] as const) {
        await f.db.transaction((tx) => writeEnquiryEdit(tx, enquiryId, { email: address }));
        expect(await addressedTo(enquiryId)).toEqual({ recordId: enquiryId, name, email: address });
      }
    });
  });

  describe("the guest lead", () => {
    it("is written once for the address, and a later call changes nothing of it", async () => {
      const email = `lead.${run}@example.test`;
      const first = loggedCall(await press({ name: "Ailsa Ross", phone: "0141 496 0201", email }));
      loggedCall(await press({ name: "A Ross", phone: "0141 496 0202", email }));
      const { rows } = await f.pool.query("SELECT email, name, phone, first_enquiry_id FROM guest_leads WHERE email = $1", [email]);
      expect(rows).toEqual([{ email, name: "Ailsa Ross", phone: "0141 496 0201", first_enquiry_id: first.enquiryId }]);
    });
  });

  describe("what cannot be kept", () => {
    it("a room the venue closed, or another venue's: nothing is logged", async () => {
      const before = await written();
      for (const spaceId of [closedRoom, otherVenuesRoom, randomUUID()]) {
        const res = await press({ name: "Somebody", phone: newNumber(), spaceId });
        expect(res.statusCode, res.body).toBe(400);
        expect(res.json()).toEqual({ error: "That room is no longer in use at this venue. Choose another, or none.", code: "SPACE_VENUE_MISMATCH" });
      }
      expect(await written()).toEqual(before);
    });

    it("a call at a venue with no room in use: nothing is logged, and it says what is missing", async () => {
      await f.pool.query("UPDATE spaces SET deleted_at = now() WHERE id = $1", [otherVenuesRoom]);
      try {
        const before = await written();
        const res = await press({ name: "Somebody", phone: newNumber() }, { who: "otherStaff", venueId: f.otherVenueId });
        expect(res.statusCode, res.body).toBe(409);
        expect(res.json()).toMatchObject({ code: "VENUE_HAS_NO_ROOM" });
        expect(await written()).toEqual(before);
      } finally {
        await f.pool.query("UPDATE spaces SET deleted_at = NULL WHERE id = $1", [otherVenuesRoom]);
      }
    });

    it.each([
      ["neither a number nor an address", { name: "Nobody Reachable" }],
      ["only spaces for both", { name: "Nobody Reachable", phone: "   ", email: " " }],
      ["a number that is none", { phone: "12345" }],
      ["an address that is none", { phone: "0141 496 0301", email: "sarah at home" }],
      ["a day the calendar has not", { phone: "0141 496 0301", date: "2027-02-30" }],
      ["no guests at all", { phone: "0141 496 0301", guests: 0 }],
      ["a field it does not know", { phone: "0141 496 0301", state: "approved" }],
    ])("%s", async (_what, call) => {
      const before = await written();
      const res = await press(call);
      expect(res.statusCode, res.body).toBe(400);
      expect(res.json()).toMatchObject({ code: "VALIDATION_ERROR" });
      expect(await written()).toEqual(before);
    });

    it("a press with no key, or one that is no key: nothing is logged", async () => {
      const before = await written();
      for (const key of [null, "press-1"]) {
        const res = await press({ phone: newNumber() }, { key });
        expect(res.statusCode, res.body).toBe(400);
      }
      expect(await written()).toEqual(before);
    });

    it("leaves nothing of a call when a later step fails, and the same press keeps it once it can be", async () => {
      const key = randomUUID();
      const call = { name: "Alasdair Boyd", phone: newNumber(), email: `half.${run}@example.test` };
      const before = await written();
      failing.reply = true;
      expect((await press(call, { key })).statusCode).toBe(500);
      expect(await written()).toEqual(before);
      failing.reply = false;
      expect(loggedCall(await press(call, { key })).answered).toBe(true);
    });

    it("keeps the call, and says so, when only the team's notice fails", async () => {
      failing.notice = true;
      const answer = loggedCall(await press({ name: "Shona Weir", phone: newNumber() }));
      expect((await stored(answer.enquiryId)).name).toBe("Shona Weir");
      const failures = logged.filter(([fields]) => (fields as { event?: string } | undefined)?.event === "enquiry.notification_failed");
      expect(failures).toHaveLength(1);
    });
  });

  it("logs ids only: never the caller's name, number, address or words", async () => {
    const phone = newNumber();
    loggedCall(await press({ sentence: "Private words about a surprise party", name: "Private Person", phone, email: `private.${run}@example.test` }));
    const said = JSON.stringify(logged);
    expect(said).toContain("enquiry.call_logged");
    for (const word of ["Private", phone, phone.replace(/\s/gu, ""), `private.${run}`]) expect(said).not.toContain(word);
  });

  describe("who may log a call, or ask who holds a number", () => {
    const outsiders: readonly PeopleFixtureUser[] = ["hallkeeper", "planner", "caterer", "otherStaff", "platformAdmin"];

    function known(payload: Record<string, unknown>, who: PeopleFixtureUser = "staff", venueId = f.venueId): Promise<LightMyRequestResponse> {
      return f.server.inject({ method: "POST", url: `/venues/${venueId}/enquiry-intake/known-callers`, headers: f.bearer(who), payload });
    }

    it.each(["admin", "manager", "staff", "sales"] as const)("the venue's %s may", async (who) => {
      loggedCall(await press({ phone: newNumber() }, { who }));
      expect((await known({ phone: "0141 496 0401" }, who)).statusCode).toBe(200);
    });

    it.each(outsiders)("%s may not, whatever they send, and nothing is written", async (who) => {
      const before = await written();
      for (const call of [{ phone: newNumber() }, {}]) {
        for (const venueId of [f.venueId, randomUUID()]) {
          const logging = await press(call, { who, venueId });
          expect([logging.statusCode, logging.json()]).toEqual([403, REFUSED]);
          const asking = await known(call, who, venueId);
          expect([asking.statusCode, asking.json()]).toEqual([403, REFUSED]);
        }
      }
      expect(await written()).toEqual(before);
    });

    it("nobody who is not signed in may", async () => {
      const before = await written();
      for (const path of ["enquiry-intake", "enquiry-intake/known-callers"]) {
        const res = await f.server.inject({
          method: "POST", url: `/venues/${f.venueId}/${path}`, headers: { "idempotency-key": randomUUID() }, payload: { phone: newNumber() },
        });
        expect(res.statusCode).toBe(401);
      }
      expect(await written()).toEqual(before);
    });

    it("a venue that has closed takes no call from its own team", async () => {
      await f.pool.query("UPDATE venues SET deleted_at = now() WHERE id = $1", [f.otherVenueId]);
      try {
        const res = await press({ phone: newNumber() }, { who: "otherStaff", venueId: f.otherVenueId });
        expect([res.statusCode, res.json()]).toEqual([403, REFUSED]);
        const asking = await known({ phone: "0141 496 0401" }, "otherStaff", f.otherVenueId);
        expect([asking.statusCode, asking.json()]).toEqual([403, REFUSED]);
      } finally {
        await f.pool.query("UPDATE venues SET deleted_at = NULL WHERE id = $1", [f.otherVenueId]);
      }
    });

    async function whoHolds(asked: Record<string, unknown>): Promise<KnownCallers> {
      const res = await known(asked);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.headers["cache-control"]).toBe("private, no-store");
      return KnownCallersSchema.strict().parse(res.json<{ data: unknown }>().data);
    }

    it("names the venue's own live people who hold the number or the address, whoever is both first, and writes nothing", async () => {
      const email = `both.${run}@example.test`;
      const organisation = await f.addOrganisation({ name: "Clyde Events", kind: "organisation" });
      const byPhone = await f.addPerson({ name: "Phone Only", phones: ["0141 496 0501"] });
      const both = await f.addPerson({ name: "Both Of Them", phones: ["0141-496-0501"], emails: [email], organisations: [organisation] });
      const gone = await f.addPerson({ name: "Removed", phones: ["0141 496 0501"] });
      await f.pool.query("UPDATE contacts SET deleted_at = now() WHERE id = $1", [gone]);
      await f.addPerson({ name: "Another Venue's", phones: ["0141 496 0501"], emails: [email], venueId: f.otherVenueId });
      const before = await written();
      expect(await whoHolds({ phone: "01414960501", email: ` ${email.toUpperCase()} ` })).toEqual({
        people: [
          { contactId: both, name: "Both Of Them", organisationName: "Clyde Events", email, phone: "0141-496-0501", matchedBy: ["phone", "email"] },
          { contactId: byPhone, name: "Phone Only", organisationName: null, email: null, phone: "0141 496 0501", matchedBy: ["phone"] },
        ],
        more: false,
      });
      expect(await written()).toEqual(before);
    });

    it("names whoever the venue heard from last first, and those it never heard from at the end", async () => {
      const phone = "0141 496 0503";
      const [ailsa, tom, never] = [
        await f.addPerson({ name: "Ailsa Grant", phones: [phone] }),
        await f.addPerson({ name: "Tom Hay", phones: [phone] }),
        await f.addPerson({ name: "Never Rang", phones: [phone] }),
      ];
      const heard = async (id: string, day: string): Promise<void> => {
        await f.pool.query("UPDATE contacts SET last_contact_at = $2 WHERE id = $1", [id, `${day}T10:00:00Z`]);
      };
      await heard(ailsa, "2026-11-02");
      await heard(tom, "2026-12-01");
      expect((await whoHolds({ phone })).people.map((person) => person.contactId)).toEqual([tom, ailsa, never]);
      await heard(ailsa, "2026-12-20");
      expect((await whoHolds({ phone })).people.map((person) => person.contactId)).toEqual([ailsa, tom, never]);
    });

    it("finds nobody for a number still being typed, and says when more people hold one than it names", async () => {
      expect(await whoHolds({ phone: "0141" })).toEqual({ people: [], more: false });
      for (let index = 0; index <= KNOWN_CALLERS_LIMIT; index += 1) {
        await f.addPerson({ name: `Switchboard ${String(index)}`, phones: ["0141 496 0502"] });
      }
      const answer = await whoHolds({ phone: "0141 496 0502" });
      expect(answer.people).toHaveLength(KNOWN_CALLERS_LIMIT);
      expect(answer.more).toBe(true);
    });

    it("asks for one of the two", async () => {
      expect((await known({ phone: " " })).statusCode).toBe(400);
      expect((await known({})).statusCode).toBe(400);
    });
  });
});
