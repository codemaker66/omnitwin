import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PriceEstimateResponseSchema, VENUE_ACCESS_ENQUIRY_TYPE, VENVIEWER_PRICING_ENQUIRY_TYPE } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { publicEnquiryRoutes } from "../routes/public-enquiries.js";
import { enquiryRoutes } from "../routes/enquiries.js";
import { enquiryAcknowledgement, formatEnGbDate } from "../services/email-templates.js";
import {
  DEFAULT_EMAIL_FROM,
  isDefaultEmailFrom,
  resolveEmailFrom,
  resolveEmailReplyTo,
  sendEmailAsync,
} from "../services/email.js";
import { nothingLeftRunning } from "./helpers/nothing-left-running.js";

// ---------------------------------------------------------------------------
// The organiser's acknowledgement, and the notification that fires with it.
//
// A public enquiry used to produce a 201 and silence: the guest heard nothing
// back, and the only in-product signal was an email to hallkeepers. This suite
// pins both halves of the fix against a real database — the acknowledgement is
// queued to the organiser, and a venue-scoped notification is written for the
// commercial roles — plus the venue-voice details the copy has to carry.
//
// Opt-in, isolated PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const testUrl = process.env["VENVIEWER_ROUTE_TEST_DATABASE_URL"];
if (testUrl !== undefined) {
  const parsed = new URL(testUrl);
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)
    || parsed.hostname !== "127.0.0.1" || parsed.port !== "55476"
    || parsed.pathname !== "/venviewer_route_atomicity_test"
    || parsed.search !== "" || parsed.hash !== "") {
    throw new Error("Enquiry acknowledgement tests require their explicit isolated loopback database");
  }
}

const VENUE = "22222222-2222-4222-8222-222222222222";
const SPACE = "44444444-4444-4444-8444-444444444444";
const VENUE_SLUG = "trades-hall-glasgow";
const ORGANISER = "organiser@example.test";

// ---------------------------------------------------------------------------
// Venue voice — pure, no database
// ---------------------------------------------------------------------------

/** react-email interpolates with `<!-- -->` separators, so the rendered HTML
 *  reads "Dear <!-- -->Elaine Fraser<!-- -->,". Strip the markers before
 *  asserting on prose the organiser actually sees. */
function readableText(html: string): string {
  return html.replaceAll("<!-- -->", "");
}

describe("the venue's acknowledgement copy", () => {
  it("writes the date the way a British organiser reads it", () => {
    // en-GB long form, as Intl renders it — day name, day, month, year.
    expect(formatEnGbDate("2026-10-02")).toBe("Friday, 2 October 2026");
    // A date at the very start of the day must not slip to the day before.
    expect(formatEnGbDate("2026-01-01")).toBe("Thursday, 1 January 2026");
    // Not the US order: an en-GB reader must never see "October 2, 2026".
    expect(formatEnGbDate("2026-10-02")).not.toContain("October 2,");
  });

  it("passes an unparseable date through rather than printing Invalid Date", () => {
    expect(formatEnGbDate("not-a-date")).toBe("not-a-date");
    expect(formatEnGbDate("")).toBe("");
  });

  it("greets the organiser by name, in the venue's voice, with no unsubscribe", async () => {
    const { subject, html } = await enquiryAcknowledgement({
      venueName: "Trades Hall Glasgow",
      roomName: "Grand Hall",
      organiserName: "Elaine Fraser",
      eventType: "Wedding",
      eventDate: "2026-10-02",
      guestCount: 120,
      replyToEmail: "events@example.test",
    });

    const text = readableText(html);
    expect(subject).toBe("We have your enquiry — Trades Hall Glasgow");
    expect(text).toContain("Dear Elaine Fraser");
    expect(text).toContain("Trades Hall Glasgow");
    expect(text).toContain("Grand Hall");
    expect(text).toContain("Friday, 2 October 2026");
    expect(text).toContain("events@example.test");
    // The venue signs it, not the platform.
    expect(text).toContain("The events team, Trades Hall Glasgow");
    expect(text).toContain("Sent by the events team at Trades Hall Glasgow");
    expect(html).not.toContain("VENVIEWER");
    // A transactional reply carries no unsubscribe affordance.
    expect(html.toLowerCase()).not.toContain("unsubscribe");
  });

  // Blake, 12 November 2026, "Name if it looks real": the reply goes in the
  // venue's name to an address nobody has confirmed, so it repeats a name only
  // when the name reads as one.
  it("greets by a name only when it reads as one, and otherwise says Hello", async () => {
    async function greetingFor(organiserName: string | null): Promise<string | undefined> {
      const { html } = await enquiryAcknowledgement({
        venueName: "Trades Hall Glasgow", roomName: null, organiserName,
        eventType: null, eventDate: null, guestCount: null, replyToEmail: null,
      });
      return /<\/h[1-6]>\s*<p[^>]*>([\s\S]*?)<\/p>/u.exec(readableText(html))?.[1]?.replaceAll("&#x27;", "'");
    }
    const sixty = "Abcdefghij".repeat(6);
    expect(await greetingFor("Siobhán O’Neill-Smith")).toBe("Dear Siobhán O’Neill-Smith,");
    expect(await greetingFor("Mary O'Brien")).toBe("Dear Mary O'Brien,");
    expect(await greetingFor("J. R. Fraser")).toBe("Dear J. R. Fraser,");
    // Initials run together, and a title with its stop, are still names.
    expect(await greetingFor("J.R.R. Tolkien")).toBe("Dear J.R.R. Tolkien,");
    expect(await greetingFor("Dr. Ailsa Grant Jr.")).toBe("Dear Dr. Ailsa Grant Jr.,");
    expect(await greetingFor(sixty)).toBe(`Dear ${sixty},`);
    for (const refused of [
      null, `${sixty}k`, "Elaine Fraser 2", "elaine@example.test", "Elaine / Fraser", "Re: your deposit",
      "Elaine‮resarF", "Elaine\nFraser", "- . '",
      // A web address needs no digit, '/' or ':': mail programs make a link of
      // words joined by a full stop. "Dr.Smith" pays for that with a Hello.
      "pay at th-deposit.example", "www.example.test", "Visit x.co now", "Dr.Smith",
    ]) {
      expect(await greetingFor(refused), JSON.stringify(refused)).toBe("Hello,");
    }
  });

  it("omits fields the organiser did not give", async () => {
    const { html } = await enquiryAcknowledgement({
      venueName: "Trades Hall Glasgow",
      roomName: "Saloon",
      organiserName: ORGANISER,
      eventType: null,
      eventDate: null,
      guestCount: null,
      replyToEmail: null,
    });
    expect(html).not.toContain("Occasion");
    expect(html).not.toContain("Guests");
    expect(html).toContain("Saloon");
  });

  /** The reply to a guest who gave these of the four facts, and nothing else. */
  async function replyTo(given: { readonly roomName?: string; readonly eventType?: string; readonly eventDate?: string; readonly guestCount?: number }): Promise<string> {
    const { html } = await enquiryAcknowledgement({
      venueName: "Trades Hall Glasgow", organiserName: null, replyToEmail: null,
      roomName: null, eventType: null, eventDate: null, guestCount: null, ...given,
    });
    return readableText(html);
  }

  // An address alone is enough to ask with: there is then nothing to list.
  it("lists nothing back to a guest who gave only an address", async () => {
    const text = await replyTo({});
    expect(text).not.toContain("Here is what you told us");
    expect(text).not.toContain("If anything above is wrong");
    expect(text).toContain("If you would like to add to it, simply reply to this message.");
  });

  it.each([
    { roomName: "Saloon" }, { eventType: "Wedding" }, { eventDate: "2027-05-14" }, { guestCount: 80 },
  ])("lists back the one thing a guest gave: %o", async (given) => {
    const text = await replyTo(given);
    expect(text).toContain("Here is what you told us:");
    expect(text).toContain("If anything above is wrong, or you would like to add to it, simply reply to this message.");
  });

  // "Here is what you told us" must be what they told us: a guest who named
  // no room is never told they asked for the room the enquiry is filed under.
  it("names no room to a guest who chose none", async () => {
    const { html } = await enquiryAcknowledgement({
      venueName: "Trades Hall Glasgow",
      roomName: null,
      organiserName: ORGANISER,
      eventType: "Wedding",
      eventDate: null,
      guestCount: 80,
      replyToEmail: null,
    });
    const text = readableText(html);
    expect(text).toContain("Your enquiry is with our events team");
    expect(text).not.toContain("Room");
    expect(text).toContain("Wedding");
  });
});

// ---------------------------------------------------------------------------
// Sender identity — the code path that reads EMAIL_FROM / EMAIL_REPLY_TO
// ---------------------------------------------------------------------------

describe("sender identity", () => {
  const savedFrom = process.env["EMAIL_FROM"];
  const savedReplyTo = process.env["EMAIL_REPLY_TO"];

  afterEach(() => {
    if (savedFrom === undefined) delete process.env["EMAIL_FROM"];
    else process.env["EMAIL_FROM"] = savedFrom;
    if (savedReplyTo === undefined) delete process.env["EMAIL_REPLY_TO"];
    else process.env["EMAIL_REPLY_TO"] = savedReplyTo;
  });

  it("falls back to the platform identity, and says so", () => {
    delete process.env["EMAIL_FROM"];
    expect(resolveEmailFrom()).toBe(DEFAULT_EMAIL_FROM);
    expect(isDefaultEmailFrom()).toBe(true);
  });

  it("sends as the venue once the deployment variable is set", () => {
    process.env["EMAIL_FROM"] = "Trades Hall Glasgow <events@example.test>";
    expect(resolveEmailFrom()).toBe("Trades Hall Glasgow <events@example.test>");
    expect(isDefaultEmailFrom()).toBe(false);
  });

  it("treats a blank variable as unset rather than as an empty header", () => {
    process.env["EMAIL_FROM"] = "   ";
    process.env["EMAIL_REPLY_TO"] = "  ";
    expect(resolveEmailFrom()).toBe(DEFAULT_EMAIL_FROM);
    expect(resolveEmailReplyTo()).toBeNull();
  });

  it("carries a monitored reply-to when one is configured", () => {
    process.env["EMAIL_REPLY_TO"] = "events@example.test";
    expect(resolveEmailReplyTo()).toBe("events@example.test");
  });
});

// ---------------------------------------------------------------------------
// The route — acknowledgement queued, notification written
// ---------------------------------------------------------------------------

describe.skipIf(testUrl === undefined)("public enquiry side effects on isolated PostgreSQL", () => {
  let pool: Pool;
  let server: FastifyInstance;
  const fixtureSchema = `enquiry_ack_${randomUUID().replaceAll("-", "")}`;
  const tables: PgTable[] = [
    schema.venues, schema.spaces, schema.configurations, schema.enquiries,
    schema.enquiryStatusHistory, schema.guestLeads, schema.users,
    schema.eventPlanNotifications, schema.emailSends, schema.pricingRules,
    // A booking enquiry finds or makes its person in the People Book (T-665).
    schema.clientAccounts, schema.contacts, schema.contactPoints, schema.accountMemberships,
    // An approval works the enquiry, which gets its event (services/enquiry-event.ts): what of the
    // enquiry's own reaches an event is read (its held dates, deals and proposals, its floor plan, and
    // what its proposals with no event reach through their deposit requests and agreements), and a new
    // event is made with its phases and linked; first, whether the join decides a deal of it before it (an open
    // deal of its own with no event that no open question holds back: event_link_reviews).
    schema.bookings, schema.opportunities, schema.proposals, schema.events, schema.eventPhases,
    schema.eventConfigurationLinks, schema.proposalDepositRequests, schema.payments, schema.proposalContractVersions,
    schema.eventLinkReviews,
    // An approval's email says whether a booking of theirs is confirmed, and whose a booking is goes by when it was (services/booked-letter.ts).
    schema.bookingStatusHistory,
    // An edit of an enquiry's name looks for the events made for the enquiry (services/people-erasure.ts):
    // on the events themselves, and in the join's record of those it made. None of these cases writes to it.
    schema.eventLinkJoins,
  ];
  const savedTwinSlugs = process.env["TWIN_PUBLIC_VENUE_SLUGS"];

  beforeAll(async () => {
    process.env["TWIN_PUBLIC_VENUE_SLUGS"] = VENUE_SLUG;
    pool = new Pool({
      connectionString: testUrl, application_name: fixtureSchema, max: 4,
      options: `-c search_path=${fixtureSchema}`,
    });
    await pool.query(`CREATE SCHEMA "${fixtureSchema}"`);
    for (const table of tables) {
      const config = getTableConfig(table);
      const columns = config.columns.map((column) => {
        let defaultSql = "";
        if (column.name === "id") defaultSql = " primary key default gen_random_uuid()";
        else if (column.name === "created_at" || column.name === "updated_at") defaultSql = " default now()";
        else if (column.name === "revision") defaultSql = " default 1";
        return `"${column.name}" ${column.getSQLType()}${defaultSql}`;
      });
      await pool.query(`CREATE TABLE "${config.name}" (${columns.join(", ")})`);
    }
    // sendEmail dedupes on this constraint; without it a retry would send twice.
    await pool.query("ALTER TABLE email_sends ADD UNIQUE (idempotency_key)");

    const db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(publicEnquiryRoutes, { db, prefix: "/public" });
    await server.register(enquiryRoutes, { db, prefix: "/enquiries" });
    await server.ready();
  }, 120_000);

  // An email reads whose it is, enquiries first and then venues (services/email-venue.ts). The tables are
  // taken in that order here too: the other way round each could hold what the other waits for, and
  // PostgreSQL would end one of them.
  async function emptyTables(): Promise<void> {
    await pool.query(
      `TRUNCATE enquiries, venues, spaces, configurations, enquiry_status_history, guest_leads, users, event_plan_notifications, email_sends, pricing_rules, client_accounts, contacts, contact_points, account_memberships,
        bookings, booking_status_history, opportunities, proposals, events, event_phases, event_configuration_links, proposal_deposit_requests,
        proposal_contract_versions, event_link_reviews`,
    );
  }

  /** Between two cases: what the first set off has finished, and then its rows go. */
  async function clearTheCaseBefore(): Promise<void> {
    await nothingLeftRunning();
    await emptyTables();
  }

  /** How many of this suite's own connections wait for a lock. */
  async function waitingForALock(): Promise<number> {
    const waiting = await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
      [fixtureSchema],
    );
    return Number(waiting.rows[0]?.count);
  }

  beforeEach(async () => {
    await clearTheCaseBefore();
    // The venue's clock, as the real column's default gives it (a new event is made on it).
    await pool.query(
      "INSERT INTO venues (id, name, slug, address, timezone) VALUES ($1, 'Trades Hall Glasgow', $2, '85 Glassford Street', 'Europe/London')",
      [VENUE, VENUE_SLUG],
    );
    await pool.query(
      "INSERT INTO spaces (id, venue_id, name, sort_order) VALUES ($1, $2, 'Grand Hall', 0)",
      [SPACE, VENUE],
    );
  }, 60_000);

  afterAll(async () => {
    if (savedTwinSlugs === undefined) delete process.env["TWIN_PUBLIC_VENUE_SLUGS"];
    else process.env["TWIN_PUBLIC_VENUE_SLUGS"] = savedTwinSlugs;
    if (server !== undefined) await server.close();
    if (pool !== undefined) {
      await nothingLeftRunning();
      // Only the random schema created by this invocation is removed.
      await pool.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
      await pool.end();
    }
  }, 60_000);

  async function submitEnquiry(): Promise<string> {
    const res = await server.inject({
      method: "POST",
      url: "/public/enquiries",
      payload: {
        venueSlug: VENUE_SLUG,
        email: ORGANISER,
        name: "Elaine Fraser",
        eventType: "Wedding",
        eventDate: "2026-10-02",
        guestCount: 120,
      },
    });
    expect(res.statusCode).toBe(201);
    const body = JSON.parse(res.body) as { data: { enquiryId: string } };
    return body.data.enquiryId;
  }

  /** sendEmailAsync is fire-and-forget on setImmediate; wait for its audit row. */
  async function waitForEmail(key: string): Promise<{ recipient: string; subject: string; status: string }> {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const rows = await pool.query<{ recipient: string; subject: string; status: string }>(
        "SELECT recipient, subject, status FROM email_sends WHERE idempotency_key = $1", [key],
      );
      const row = rows.rows[0];
      if (row !== undefined) return row;
      await new Promise((resolve) => { setTimeout(resolve, 40); });
    }
    throw new Error(`no email_sends row for ${key}`);
  }

  /** The message the Enquiries desk shows for an enquiry, as stored. */
  async function storedMessage(enquiryId: string): Promise<string | null | undefined> {
    const rows = await pool.query<{ message: string | null }>("SELECT message FROM enquiries WHERE id = $1", [enquiryId]);
    return rows.rows[0]?.message;
  }

  /** Where the enquiry says it came from, and the room it is filed under. */
  async function storedSource(enquiryId: string): Promise<{ source: string | null; room_chosen: boolean; space_id: string } | undefined> {
    const rows = await pool.query<{ source: string | null; room_chosen: boolean; space_id: string }>(
      "SELECT source, room_chosen, space_id FROM enquiries WHERE id = $1", [enquiryId]);
    return rows.rows[0];
  }

  it("records a walkthrough enquiry's source in its own column, with no room chosen and no note", async () => {
    const enquiryId = await submitEnquiry();
    expect(await storedMessage(enquiryId)).toBeNull();
    expect(await storedSource(enquiryId)).toEqual({ source: "walkthrough", room_chosen: false, space_id: SPACE });
  });

  it("files a room the guest names as their choice, and names it to the team", async () => {
    const saloon = randomUUID();
    await pool.query("INSERT INTO spaces (id, venue_id, name, slug, sort_order) VALUES ($1, $2, 'Saloon', 'saloon', 1)", [saloon, VENUE]);
    const res = await server.inject({
      method: "POST",
      url: "/public/enquiries",
      payload: { venueSlug: VENUE_SLUG, roomSlug: "saloon", source: "website", email: ORGANISER, name: "Elaine Fraser", message: "A Friday in June." },
    });
    expect(res.statusCode, res.body).toBe(201);
    const enquiryId = (JSON.parse(res.body) as { data: { enquiryId: string } }).data.enquiryId;
    expect(await storedSource(enquiryId)).toEqual({ source: "website", room_chosen: true, space_id: saloon });
    expect(await storedMessage(enquiryId)).toBe("A Friday in June.");
    const notices = await pool.query<{ title: string; body: string }>("SELECT DISTINCT title, body FROM event_plan_notifications");
    expect(notices.rows).toEqual([{ title: "New enquiry — Saloon", body: "Elaine Fraser enquired about Saloon. Open Enquiries to respond." }]);
  });

  it("files a room the venue does not have as no room chosen, and keeps the enquiry", async () => {
    const res = await server.inject({
      method: "POST",
      url: "/public/enquiries",
      payload: { venueSlug: VENUE_SLUG, roomSlug: "ballroom", email: ORGANISER },
    });
    expect(res.statusCode, res.body).toBe(201);
    const enquiryId = (JSON.parse(res.body) as { data: { enquiryId: string } }).data.enquiryId;
    expect(await storedSource(enquiryId)).toEqual({ source: "walkthrough", room_chosen: false, space_id: SPACE });
  });

  it("tells the team where a roomless enquiry came from, and that no room was chosen", async () => {
    await submitEnquiry();
    const notices = await pool.query<{ title: string; body: string }>("SELECT DISTINCT title, body FROM event_plan_notifications");
    expect(notices.rows).toEqual([{
      title: "New enquiry",
      body: "Elaine Fraser enquired from the walkthrough for a wedding on Friday 2 October 2026, without choosing a room. Open Enquiries to respond.",
    }]);
  });

  it("approves a roomless enquiry at the venue, never for the room it is filed under", async () => {
    const enquiryId = await submitEnquiry();
    await pool.query("UPDATE enquiries SET state = 'under_review' WHERE id = $1", [enquiryId]);
    const staff = { id: randomUUID(), email: "events@example.test", role: "staff", venueId: VENUE };
    const res = await server.inject({
      method: "POST",
      url: `/enquiries/${enquiryId}/transition`,
      headers: { authorization: `Bearer ${JSON.stringify(staff)}` },
      payload: { status: "approved" },
    });
    expect(res.statusCode, res.body).toBe(200);
    const sent = await waitForEmail(`enquiry-approved:${enquiryId}`);
    expect(sent.subject).toBe("Your enquiry at Trades Hall Glasgow: next steps");
    // Saying yes to an enquiry holds no date, so what the route sends never
    // says "approved", which a guest reads as booked.
    expect(sent.subject).not.toMatch(/approv/iu);
    // It works the enquiry, which gets its event: a draft at the venue.
    const filed = await pool.query<{ status: string; venue_id: string }>(
      "SELECT e.status, e.venue_id FROM enquiries q JOIN events e ON e.id = q.event_id WHERE q.id = $1", [enquiryId],
    );
    expect(filed.rows).toEqual([{ status: "draft", venue_id: VENUE }]);
  });

  it("acknowledges the organiser by email", async () => {
    const enquiryId = await submitEnquiry();
    const sent = await waitForEmail(`enquiry-acknowledged:${enquiryId}`);
    expect(sent.recipient).toBe(ORGANISER);
    expect(sent.subject).toBe("We have your enquiry — Trades Hall Glasgow");
  });

  it("writes a venue-scoped notification for the commercial roles", async () => {
    const enquiryId = await submitEnquiry();
    const rows = await pool.query<{
      audience_role: string; venue_id: string; event_id: string | null; action_path: string;
    }>("SELECT audience_role, venue_id, event_id, action_path FROM event_plan_notifications ORDER BY audience_role");

    expect(rows.rows.length).toBeGreaterThan(0);
    const roles = rows.rows.map((row) => row.audience_role);
    // Everyone who works the pipeline hears; the enquiry has no event.
    expect([...roles].sort()).toEqual(["admin", "manager", "sales", "staff"]);
    for (const row of rows.rows) {
      expect(row.venue_id).toBe(VENUE);
      expect(row.event_id).toBeNull();
      expect(row.action_path).toBe("/dashboard?view=enquiries");
    }
    expect(enquiryId).toMatch(/^[0-9a-f-]{36}$/u);
  });

  // The workspace gate's "Request access" rides this route so the ask reaches
  // the inbox, but the person wants to be let into the venue's workspace, not
  // to book a room. The booking acknowledgement ("we will talk you through
  // dates, rooms and costs", "Occasion: venue-access") would be untrue to
  // them, so it is not sent, and the team is told what actually arrived.
  it("answers a venue-access request as one, not as a room booking", async () => {
    const requester = "uninvited@example.test";
    const res = await server.inject({
      method: "POST",
      url: "/public/enquiries",
      payload: {
        venueSlug: VENUE_SLUG,
        email: requester,
        eventType: VENUE_ACCESS_ENQUIRY_TYPE,
        message: `Venue access request from ${requester}.`,
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    const enquiryId = (JSON.parse(res.body) as { data: { enquiryId: string } }).data.enquiryId;
    // It did not come from the walkthrough, so the desk must not say it did.
    expect(await storedMessage(enquiryId)).toBe(`Venue access request from ${requester}.`);
    expect(await storedSource(enquiryId)).toMatchObject({ source: "website", room_chosen: false });

    const notifications = await pool.query<{ audience_role: string; title: string; body: string }>(
      "SELECT audience_role, title, body FROM event_plan_notifications ORDER BY audience_role");
    expect(notifications.rows.map((row) => row.audience_role)).toContain("admin");
    for (const row of notifications.rows) {
      expect(row.title).toBe("Access request");
      expect(row.body).toBe(`${requester} asked for access to Trades Hall Glasgow's Venviewer workspace. Open Enquiries to read the request.`);
    }

    // Every email the request set off has been recorded, so none here means
    // none was queued at all.
    await nothingLeftRunning();
    const sent = await pool.query<{ count: string }>(
      "SELECT count(*) AS count FROM email_sends WHERE idempotency_key = $1 OR recipient = $2",
      [`enquiry-acknowledged:${enquiryId}`, requester],
    );
    expect(sent.rows[0]?.count).toBe("0");
  });

  // The pricing page's "Talk to us about your venue" is a venue asking about
  // Venviewer for its own rooms. The booking acknowledgement would thank them
  // "for thinking of" this venue and promise to talk through its rooms and
  // costs; the pricing page already says "Thank you. We will reply to ...".
  it("tells the team what a pricing-page enquiry is, and sends no booking acknowledgement", async () => {
    const prospect = "operations@other-venue.example";
    const res = await server.inject({
      method: "POST",
      url: "/public/enquiries",
      payload: {
        venueSlug: VENUE_SLUG,
        email: prospect,
        eventType: VENVIEWER_PRICING_ENQUIRY_TYPE,
        message: "We let three rooms and a courtyard.",
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    const enquiryId = (JSON.parse(res.body) as { data: { enquiryId: string } }).data.enquiryId;
    expect(await storedMessage(enquiryId)).toBe("We let three rooms and a courtyard.");
    expect(await storedSource(enquiryId)).toMatchObject({ source: "website", room_chosen: false });

    const notifications = await pool.query<{ title: string; body: string }>(
      "SELECT title, body FROM event_plan_notifications");
    expect(notifications.rows.length).toBeGreaterThan(0);
    for (const row of notifications.rows) {
      expect(row.title).toBe("Venviewer enquiry");
      expect(row.body).toBe(`${prospect} asked about Venviewer for their own venue, from the pricing page. Open Enquiries to read it.`);
    }

    await nothingLeftRunning();
    const sent = await pool.query<{ count: string }>(
      "SELECT count(*) AS count FROM email_sends WHERE idempotency_key = $1 OR recipient = $2",
      [`enquiry-acknowledged:${enquiryId}`, prospect],
    );
    expect(sent.rows[0]?.count).toBe("0");
  });

  // A request reaches the same inbox as a booking, but approving or declining
  // it would email the sender a booking outcome they never asked for. Staff
  // mark it done instead, and can reopen it.
  describe("a request in the venue's inbox", () => {
    const staff = { id: randomUUID(), email: "events@example.test", role: "staff", venueId: VENUE };

    async function submitAccessRequest(): Promise<string> {
      const res = await server.inject({
        method: "POST",
        url: "/public/enquiries",
        payload: { venueSlug: VENUE_SLUG, email: "uninvited@example.test", eventType: VENUE_ACCESS_ENQUIRY_TYPE },
      });
      expect(res.statusCode, res.body).toBe(201);
      return (JSON.parse(res.body) as { data: { enquiryId: string } }).data.enquiryId;
    }

    async function transition(
      enquiryId: string,
      status: string,
      actor: Record<string, string | null> = staff,
      from?: string,
    ): Promise<{ statusCode: number; code: string | undefined; state: string | undefined }> {
      const res = await server.inject({
        method: "POST",
        url: `/enquiries/${enquiryId}/transition`,
        headers: { authorization: `Bearer ${JSON.stringify(actor)}` },
        payload: from === undefined ? { status } : { status, from },
      });
      const body = JSON.parse(res.body) as { code?: string; data?: { state: string } };
      return { statusCode: res.statusCode, code: body.code, state: body.data?.state };
    }

    async function storedState(enquiryId: string): Promise<string | undefined> {
      const rows = await pool.query<{ state: string }>("SELECT state FROM enquiries WHERE id = $1", [enquiryId]);
      return rows.rows[0]?.state;
    }

    it("takes neither booking decision, whoever asks, and emails nobody", async () => {
      const enquiryId = await submitAccessRequest();
      const platformAdmin = { ...staff, id: randomUUID(), role: "admin", platformRole: "admin" };
      for (const actor of [staff, platformAdmin]) {
        for (const status of ["approved", "rejected"]) {
          const refused = await transition(enquiryId, status, actor);
          expect(refused.statusCode, `${actor.role} ${status}`).toBe(422);
          expect(refused.code).toBe("NOT_A_BOOKING");
        }
      }
      // One moved into review before requests had their own path is refused too.
      await pool.query("UPDATE enquiries SET state = 'under_review' WHERE id = $1", [enquiryId]);
      expect((await transition(enquiryId, "approved")).code).toBe("NOT_A_BOOKING");
      expect(await storedState(enquiryId)).toBe("under_review");

      const history = await pool.query("SELECT 1 FROM enquiry_status_history WHERE enquiry_id = $1", [enquiryId]);
      expect(history.rowCount).toBe(1);
      await nothingLeftRunning();
      const sent = await pool.query<{ count: string }>("SELECT count(*) AS count FROM email_sends");
      expect(sent.rows[0]?.count).toBe("0");
    });

    it("is marked done by the venue's team, and reopened, without an email", async () => {
      const enquiryId = await submitAccessRequest();
      expect(await transition(enquiryId, "archived")).toMatchObject({ statusCode: 200, state: "archived" });
      expect(await transition(enquiryId, "submitted")).toMatchObject({ statusCode: 200, state: "submitted" });
      // The sender cannot file it on the venue's behalf.
      const sender = { id: randomUUID(), email: "uninvited@example.test", role: "planner", venueId: null };
      expect((await transition(enquiryId, "archived", sender)).statusCode).toBe(403);

      const history = await pool.query<{ from_status: string; to_status: string; changed_by: string | null }>(
        "SELECT from_status, to_status, changed_by FROM enquiry_status_history WHERE enquiry_id = $1 ORDER BY created_at",
        [enquiryId],
      );
      expect(history.rows.slice(1)).toEqual([
        { from_status: "submitted", to_status: "archived", changed_by: staff.id },
        { from_status: "archived", to_status: "submitted", changed_by: staff.id },
      ]);
      await nothingLeftRunning();
      const sent = await pool.query<{ count: string }>("SELECT count(*) AS count FROM email_sends");
      expect(sent.rows[0]?.count).toBe("0");
    });

    it("lets sales open, follow and move what the inbox lists it, and keeps a caterer out", async () => {
      const enquiryId = await submitEnquiry();
      const sales = { ...staff, id: randomUUID(), role: "sales" };
      const caterer = { ...staff, id: randomUUID(), role: "caterer" };
      for (const url of [`/enquiries/${enquiryId}`, `/enquiries/${enquiryId}/history`]) {
        const opened = await server.inject({ method: "GET", url, headers: { authorization: `Bearer ${JSON.stringify(sales)}` } });
        expect(opened.statusCode, `sales ${url}`).toBe(200);
        const refused = await server.inject({ method: "GET", url, headers: { authorization: `Bearer ${JSON.stringify(caterer)}` } });
        expect(refused.statusCode, `caterer ${url}`).toBe(403);
      }
      expect(await transition(enquiryId, "under_review", sales)).toMatchObject({ statusCode: 200, state: "under_review" });
      expect((await transition(enquiryId, "approved", caterer)).statusCode).toBe(403);
    });

    it("shows an enquiry's quote to sales but not to a hallkeeper, who may open the enquiry", async () => {
      const enquiryId = await submitEnquiry();
      const as = (role: string): { authorization: string } => ({
        authorization: `Bearer ${JSON.stringify({ ...staff, id: randomUUID(), role })}`,
      });
      const hallkeeperOpens = await server.inject({ method: "GET", url: `/enquiries/${enquiryId}`, headers: as("hallkeeper") });
      expect(hallkeeperOpens.statusCode).toBe(200);
      const hallkeeperQuote = await server.inject({ method: "GET", url: `/enquiries/${enquiryId}/quote`, headers: as("hallkeeper") });
      expect(hallkeeperQuote.statusCode).toBe(403);
      for (const role of ["sales", "manager", "staff"]) {
        const quote = await server.inject({ method: "GET", url: `/enquiries/${enquiryId}/quote`, headers: as(role) });
        expect(quote.statusCode, `${role}: ${quote.body}`).toBe(200);
      }
    });

    // Blake, 17 October 2026: a visitor asks for a quote and is never shown a
    // price. The enquirer owns the enquiry and may change its date while it
    // is a draft, so their own quote would price any date, a raised one from
    // a Pricing desk suggestion included.
    it("never prices the enquiry for the enquirer, though they may open it", async () => {
      const enquiryId = await submitEnquiry();
      await pool.query(`INSERT INTO pricing_rules (venue_id, name, type, amount, currency, is_active, valid_from, valid_to)
        VALUES ($1, 'Grand Hall, Friday 2 October', 'flat_rate', '3150.00', 'GBP', true, '2026-10-02', '2026-10-02')`, [VENUE]);
      const enquirer = { id: randomUUID(), email: ORGANISER, role: "client", venueId: null };
      await pool.query("UPDATE enquiries SET user_id = $1 WHERE id = $2", [enquirer.id, enquiryId]);
      const asEnquirer = { authorization: `Bearer ${JSON.stringify(enquirer)}` };

      const opens = await server.inject({ method: "GET", url: `/enquiries/${enquiryId}`, headers: asEnquirer });
      expect(opens.statusCode).toBe(200);
      const quote = await server.inject({ method: "GET", url: `/enquiries/${enquiryId}/quote`, headers: asEnquirer });
      expect(quote.statusCode).toBe(403);
      expect(quote.json()).toEqual({ error: "Insufficient permissions", code: "FORBIDDEN" });

      // The venue's own team still sees the dated rate in the quote it sends.
      const sales = await server.inject({
        method: "GET", url: `/enquiries/${enquiryId}/quote`,
        headers: { authorization: `Bearer ${JSON.stringify({ ...staff, id: randomUUID(), role: "sales" })}` },
      });
      expect(sales.statusCode).toBe(200);
      expect(sales.headers["cache-control"]).toBe("private, no-store");
      expect(sales.json<{ data: { total: number } }>().data.total).toBe(3150);
    });

    // The desk tells the team that only they see a note. The enquiry's own
    // account reads the moves themselves, and the two notes it already has:
    // the one emailed to it when it was declined, and any it wrote.
    it("shows the enquiry's own account every move and none of the team's notes", async () => {
      const enquirer = { id: randomUUID(), email: ORGANISER, role: "client", venueId: null };
      async function move(enquiryId: string, actor: Record<string, string | null>, status: string, note: string): Promise<void> {
        const res = await server.inject({
          method: "POST", url: `/enquiries/${enquiryId}/transition`,
          headers: { authorization: `Bearer ${JSON.stringify(actor)}` }, payload: { status, note },
        });
        expect(res.statusCode, res.body).toBe(200);
      }
      async function notesFor(enquiryId: string, reader: Record<string, string | null>): Promise<(string | null)[][]> {
        const res = await server.inject({ method: "GET", url: `/enquiries/${enquiryId}/history`, headers: { authorization: `Bearer ${JSON.stringify(reader)}` } });
        expect(res.statusCode, res.body).toBe(200);
        return res.json<{ data: { toStatus: string; note: string | null }[] }>().data.map((entry) => [entry.toStatus, entry.note]);
      }
      const theTeam = [
        staff, { ...staff, id: randomUUID(), role: "sales" }, { ...staff, id: randomUUID(), role: "hallkeeper" },
        { ...staff, id: randomUUID(), venueId: null, platformRole: "admin" },
      ];

      const declined = await submitEnquiry();
      await pool.query("UPDATE enquiries SET user_id = $1 WHERE id = $2", [enquirer.id, declined]);
      await move(declined, staff, "under_review", "Third time they have asked. Budget is tight.");
      await move(declined, staff, "rejected", "The hall is taken that day.");
      expect(await notesFor(declined, enquirer)).toEqual([["submitted", null], ["under_review", null], ["rejected", "The hall is taken that day."]]);
      for (const reader of theTeam) {
        expect(await notesFor(declined, reader), JSON.stringify(reader)).toEqual([
          ["submitted", "Guest submission"], ["under_review", "Third time they have asked. Budget is tight."], ["rejected", "The hall is taken that day."],
        ]);
      }

      const withdrawn = await submitEnquiry();
      await pool.query("UPDATE enquiries SET user_id = $1 WHERE id = $2", [enquirer.id, withdrawn]);
      await move(withdrawn, staff, "under_review", "Ring before Friday.");
      await move(withdrawn, enquirer, "withdrawn", "We found another date.");
      expect(await notesFor(withdrawn, enquirer)).toEqual([["submitted", null], ["under_review", null], ["withdrawn", "We found another date."]]);
    });

    // No screen saves a currency other than pounds, so a rate held in another
    // one can only have been written straight into the table. The quote the
    // desk shows for the enquiry stays a pound figure: for the enquiry's 120
    // guests the price a head below would add 6,000 to it.
    it("gives an enquiry's quote in pounds on a price list that holds a rate in another currency: that rate is never added, and is named", async () => {
      const enquiryId = await submitEnquiry();
      const rate = `INSERT INTO pricing_rules (venue_id, name, type, amount, currency, is_active)
        VALUES ($1, $2, $3, $4, $5, true)`;
      await pool.query(rate, [VENUE, "Grand Hall hire", "flat_rate", "3150.00", "GBP"]);
      await pool.query(rate, [VENUE, "Dinner", "per_head", "50.00", "EUR"]);

      const res = await server.inject({
        method: "GET", url: `/enquiries/${enquiryId}/quote`,
        headers: { authorization: `Bearer ${JSON.stringify({ ...staff, id: randomUUID(), role: "sales" })}` },
      });
      expect(res.statusCode, res.body).toBe(200);
      const quote = PriceEstimateResponseSchema.safeParse(res.json<{ data: unknown }>().data);
      if (!quote.success) throw new Error(quote.error.message);
      expect(quote.data).toEqual({
        lineItems: [{ ruleName: "Grand Hall hire", description: "Flat rate", amount: 3150 }],
        subtotal: 3150, modifiers: [], total: 3150, currency: "GBP",
        otherCurrencyRates: [{ ruleName: "Dinner", currency: "EUR" }],
      });
    });

    // Owning an enquiry makes someone its customer, not the venue's team: a
    // venue role elsewhere, or with no venue yet, may withdraw their own but
    // never review, approve or decline it, and no decision is emailed.
    it("keeps the venue's moves to its own team, whoever owns the enquiry", async () => {
      const elsewhere = { id: randomUUID(), email: "events@elsewhere.test", role: "staff", venueId: randomUUID() };
      const unplaced = { id: randomUUID(), email: "new@example.test", role: "manager", venueId: null };
      for (const owner of [elsewhere, unplaced]) {
        const enquiryId = await submitEnquiry();
        await pool.query("UPDATE enquiries SET user_id = $1 WHERE id = $2", [owner.id, enquiryId]);
        expect(await transition(enquiryId, "under_review", owner), `${owner.email} review`).toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
        await pool.query("UPDATE enquiries SET state = 'under_review' WHERE id = $1", [enquiryId]);
        for (const status of ["approved", "rejected"]) {
          expect(await transition(enquiryId, status, owner), `${owner.email} ${status}`).toMatchObject({ statusCode: 403, code: "FORBIDDEN" });
        }
        expect(await storedState(enquiryId)).toBe("under_review");
        // Their own move stands: they may withdraw what they sent.
        expect(await transition(enquiryId, "withdrawn", owner)).toMatchObject({ statusCode: 200, state: "withdrawn" });
      }
      await nothingLeftRunning();
      const decisions = await pool.query<{ count: string }>(
        "SELECT count(*) AS count FROM email_sends WHERE idempotency_key LIKE 'enquiry-approved:%' OR idempotency_key LIKE 'enquiry-rejected:%'",
      );
      expect(decisions.rows[0]?.count).toBe("0");
    });

    // Two decisions at once: the one that lands second must not overwrite the
    // first, and the client must not be emailed both.
    it("takes one decision when two arrive at once, and emails only that one", async () => {
      const enquiryId = await submitEnquiry();
      await pool.query("UPDATE enquiries SET state = 'under_review' WHERE id = $1", [enquiryId]);
      const blocker = await pool.connect();
      try {
        await blocker.query("BEGIN");
        await blocker.query("SELECT id FROM enquiries WHERE id = $1 FOR UPDATE", [enquiryId]);
        const approving = transition(enquiryId, "approved");
        await expect.poll(waitingForALock, { timeout: 5000 }).toBe(1);
        // A colleague declines it meanwhile.
        await blocker.query("UPDATE enquiries SET state = 'rejected' WHERE id = $1", [enquiryId]);
        await blocker.query("COMMIT");
        expect(await approving).toMatchObject({ statusCode: 409, code: "ENQUIRY_STATUS_CHANGED" });
      } finally {
        blocker.release();
      }
      expect(await storedState(enquiryId)).toBe("rejected");
      await nothingLeftRunning();
      const approvals = await pool.query<{ count: string }>(
        "SELECT count(*) AS count FROM email_sends WHERE idempotency_key = $1", [`enquiry-approved:${enquiryId}`],
      );
      expect(approvals.rows[0]?.count).toBe("0");
      const history = await pool.query<{ to_status: string }>(
        "SELECT to_status FROM enquiry_status_history WHERE enquiry_id = $1 AND to_status = 'approved'", [enquiryId],
      );
      expect(history.rowCount).toBe(0);
    });

    // A venue admin may make any move, reopening a declined enquiry among
    // them, so the server alone cannot tell a stale screen from a decision.
    // The desk says what its screen showed, and a move from anything else is
    // refused before it decides again what a colleague already decided.
    it("refuses a decision made from a screen read before a colleague's, and emails nothing more", async () => {
      const enquiryId = await submitEnquiry();
      await pool.query("UPDATE enquiries SET state = 'under_review' WHERE id = $1", [enquiryId]);
      expect(await transition(enquiryId, "rejected", staff, "under_review")).toMatchObject({ statusCode: 200, state: "rejected" });
      const venueAdmin = { ...staff, id: randomUUID(), role: "admin" };
      expect(await transition(enquiryId, "approved", venueAdmin, "under_review"))
        .toMatchObject({ statusCode: 409, code: "ENQUIRY_STATUS_CHANGED" });
      expect(await storedState(enquiryId)).toBe("rejected");
      await nothingLeftRunning();
      const approvals = await pool.query<{ count: string }>(
        "SELECT count(*) AS count FROM email_sends WHERE idempotency_key = $1", [`enquiry-approved:${enquiryId}`],
      );
      expect(approvals.rows[0]?.count).toBe("0");
      // From the screen that shows it declined, the same admin may still reopen it.
      expect(await transition(enquiryId, "approved", venueAdmin, "rejected")).toMatchObject({ statusCode: 200, state: "approved" });
      // Its email has gone before the next case empties the tables.
      await waitForEmail(`enquiry-approved:${enquiryId}`);
    });

    it("leaves a booking's decisions as they were: an approval still emails the client", async () => {
      const enquiryId = await submitEnquiry();
      expect((await transition(enquiryId, "archived")).code).toBe("INVALID_TRANSITION");
      expect(await transition(enquiryId, "under_review")).toMatchObject({ statusCode: 200, state: "under_review" });
      expect(await transition(enquiryId, "approved")).toMatchObject({ statusCode: 200, state: "approved" });
      const sent = await waitForEmail(`enquiry-approved:${enquiryId}`);
      expect(sent.recipient).toBe(ORGANISER);
    });
  });

  // Somebody signed in writes an enquiry as a draft and may change it until it
  // is sent; from then on the venue's office works from it. An edit that was
  // still on its way when the enquiry was sent changed it all the same, and
  // nobody was told.
  describe("an enquiry its owner is still writing", () => {
    const owner = { id: randomUUID(), email: ORGANISER, role: "client", venueId: null };
    const platformAdmin = { id: randomUUID(), email: "support@example.test", role: "admin", venueId: null, platformRole: "admin" };

    type Changes = Record<string, string | number | null>;
    interface Answer { statusCode: number; body: unknown }
    interface StoredEnquiry {
      name: string;
      preferred_date: string | null;
      estimated_guests: number | null;
      message: string | null;
      state: string;
    }
    /** What draftOf() writes, as the table holds it. */
    const AS_WRITTEN: StoredEnquiry = {
      name: "Elaine Fraser", preferred_date: "2026-10-02", estimated_guests: 120, message: null, state: "draft",
    };

    const SENT_MEANWHILE = "UPDATE enquiries SET state = 'submitted' WHERE id = $1";
    const SENT_AND_WITHDRAWN = "UPDATE enquiries SET state = 'withdrawn' WHERE id = $1";
    const CHANGED_SINCE_IT_WAS_READ = {
      statusCode: 409,
      body: {
        error: "The enquiry changed after this screen read it, so nothing was done. Reload it to see where it stands.",
        code: "ENQUIRY_STATUS_CHANGED",
      },
    };

    async function draftOf(person: { readonly id: string }): Promise<string> {
      const enquiryId = await submitEnquiry();
      await pool.query("UPDATE enquiries SET user_id = $1, state = 'draft' WHERE id = $2", [person.id, enquiryId]);
      return enquiryId;
    }

    async function edit(enquiryId: string, changes: Changes, actor: Record<string, string | null>): Promise<Answer> {
      const res = await server.inject({
        method: "PATCH",
        url: `/enquiries/${enquiryId}`,
        headers: { authorization: `Bearer ${JSON.stringify(actor)}` },
        payload: changes,
      });
      return { statusCode: res.statusCode, body: res.json<unknown>() };
    }

    async function stored(enquiryId: string): Promise<StoredEnquiry | undefined> {
      const rows = await pool.query<StoredEnquiry>(
        "SELECT name, preferred_date::text AS preferred_date, estimated_guests, message, state FROM enquiries WHERE id = $1",
        [enquiryId],
      );
      return rows.rows[0];
    }

    /**
     * An edit that has read the enquiry and waits to write it, because another
     * connection holds the row. That one makes its own change (`meanwhile`,
     * given the enquiry's id; null for none) and commits, and only then can
     * the edit go on.
     */
    async function editWhileHeld(
      enquiryId: string,
      changes: Changes,
      actor: Record<string, string | null>,
      meanwhile: string | null,
    ): Promise<Answer> {
      const holder = await pool.connect();
      try {
        await holder.query("BEGIN");
        await holder.query("SELECT id FROM enquiries WHERE id = $1 FOR UPDATE", [enquiryId]);
        const editing = edit(enquiryId, changes, actor);
        await expect.poll(waitingForALock, { timeout: 5000 }).toBe(1);
        if (meanwhile !== null) await holder.query(meanwhile, [enquiryId]);
        await holder.query("COMMIT");
        return await editing;
      } finally {
        await holder.query("ROLLBACK");
        holder.release();
      }
    }

    // The second edit gives a name, so it waits at the lock taken for the name
    // and not at the write: each has to see the enquiry as it was sent.
    it.each<{ edit: Changes }>([
      { edit: { estimatedGuests: 900 } },
      { edit: { name: "Somebody Else", preferredDate: "2027-05-01" } },
    ])("does not change an enquiry that was sent while the edit was on its way: $edit", async ({ edit: changes }) => {
      const enquiryId = await draftOf(owner);
      const answer = await editWhileHeld(enquiryId, changes, owner, SENT_MEANWHILE);
      expect(answer).toEqual(CHANGED_SINCE_IT_WAS_READ);
      expect(await stored(enquiryId)).toEqual({ ...AS_WRITTEN, state: "submitted" });
    });

    it("does not change one that was sent and then withdrawn while the edit was on its way", async () => {
      const enquiryId = await draftOf(owner);
      const answer = await editWhileHeld(enquiryId, { estimatedGuests: 900 }, owner, SENT_AND_WITHDRAWN);
      expect(answer).toEqual(CHANGED_SINCE_IT_WAS_READ);
      expect(await stored(enquiryId)).toEqual({ ...AS_WRITTEN, state: "withdrawn" });
    });

    // Somebody of the venue's team who wrote the draft is held to it as a customer is.
    it("holds an owner from the venue's team to their draft as well", async () => {
      const colleague = { ...owner, role: "staff", venueId: VENUE };
      const enquiryId = await draftOf(colleague);
      const answer = await editWhileHeld(enquiryId, { estimatedGuests: 900 }, colleague, SENT_MEANWHILE);
      expect(answer).toEqual(CHANGED_SINCE_IT_WAS_READ);
      expect(await stored(enquiryId)).toEqual({ ...AS_WRITTEN, state: "submitted" });
    });

    // A closed account leaves its enquiries behind, with nobody as their owner.
    it("does not change an enquiry that stopped being theirs meanwhile", async () => {
      const enquiryId = await draftOf(owner);
      const answer = await editWhileHeld(enquiryId, { estimatedGuests: 900 }, owner,
        "UPDATE enquiries SET user_id = NULL WHERE id = $1");
      expect(answer).toEqual(CHANGED_SINCE_IT_WAS_READ);
      expect(await stored(enquiryId)).toEqual(AS_WRITTEN);
    });

    it("says the enquiry is not there when it was deleted meanwhile", async () => {
      const answers: Answer[] = [];
      for (const actor of [owner, platformAdmin]) {
        const enquiryId = await draftOf(owner);
        answers.push(await editWhileHeld(enquiryId, { estimatedGuests: 900 }, actor, "DELETE FROM enquiries WHERE id = $1"));
      }
      const notThere = { statusCode: 404, body: { error: "Enquiry not found", code: "NOT_FOUND" } };
      expect(answers).toEqual([notThere, notThere]);
    });

    it("writes an edit that had to wait, when the enquiry is still a draft", async () => {
      const enquiryId = await draftOf(owner);
      const answer = await editWhileHeld(enquiryId, { estimatedGuests: 130, message: "Ten more." }, owner, null);
      expect(answer).toMatchObject({
        statusCode: 200, body: { data: { id: enquiryId, estimatedGuests: 130, message: "Ten more.", state: "draft" } },
      });
      // What the venue keeps for itself is not in a customer's answer.
      for (const kept of ["idempotencyKey", "eventId", "loggedByUserId"]) expect(answer.body, kept).not.toHaveProperty(`data.${kept}`);
      expect(await stored(enquiryId)).toEqual({ ...AS_WRITTEN, estimated_guests: 130, message: "Ten more." });
    });

    it("lets a platform administrator correct one that was sent meanwhile", async () => {
      const enquiryId = await draftOf(owner);
      const answer = await editWhileHeld(enquiryId, { estimatedGuests: 130 }, platformAdmin, SENT_MEANWHILE);
      expect(answer).toMatchObject({
        statusCode: 200, body: { data: { id: enquiryId, estimatedGuests: 130, state: "submitted" } },
      });
      expect(await stored(enquiryId)).toEqual({ ...AS_WRITTEN, estimated_guests: 130, state: "submitted" });
    });

    it("answers as before when the enquiry was already sent, and to anybody else", async () => {
      const sent = await draftOf(owner);
      await pool.query(SENT_MEANWHILE, [sent]);
      expect(await edit(sent, { estimatedGuests: 900 }, owner))
        .toEqual({ statusCode: 403, body: { error: "Can only edit draft enquiries", code: "FORBIDDEN" } });
      expect(await stored(sent)).toEqual({ ...AS_WRITTEN, state: "submitted" });

      const draft = await draftOf(owner);
      const anotherClient = { ...owner, id: randomUUID(), email: "another@example.test" };
      const staff = { id: randomUUID(), email: "events@example.test", role: "staff", venueId: VENUE };
      for (const actor of [anotherClient, staff]) {
        expect(await edit(draft, { estimatedGuests: 900 }, actor), actor.role)
          .toEqual({ statusCode: 403, body: { error: "Insufficient permissions", code: "FORBIDDEN" } });
        expect(await stored(draft), actor.role).toEqual(AS_WRITTEN);
      }
    });

    it("keeps a draft's own day and guests when an edit gives impossible ones", async () => {
      const enquiryId = await draftOf(owner);
      const impossibleOnes: readonly Changes[] = [{ preferredDate: "2026-02-30" }, { estimatedGuests: 10_001 }];
      for (const impossible of impossibleOnes) {
        const answer = await edit(enquiryId, { ...impossible, message: "Sent beside it." }, owner);
        expect(answer, JSON.stringify(impossible)).toMatchObject({ statusCode: 400, body: { code: "VALIDATION_ERROR" } });
        expect(await stored(enquiryId), JSON.stringify(impossible)).toEqual(AS_WRITTEN);
      }
    });
  });

  it("empties its tables between two cases while an email of the first still reads whose it is", async () => {
    const enquiryId = await submitEnquiry();
    await waitForEmail(`enquiry-acknowledged:${enquiryId}`);
    const email = await pool.connect();
    try {
      await email.query("BEGIN");
      await email.query("SELECT venue_id FROM enquiries WHERE id = $1", [enquiryId]);
      const emptied = emptyTables();
      await expect.poll(waitingForALock, { timeout: 5000 }).toBe(1);
      expect((await email.query("SELECT name FROM venues WHERE id = $1", [VENUE])).rows).toHaveLength(1);
      await email.query("COMMIT");
      await emptied;
    } finally {
      await email.query("ROLLBACK");
      email.release();
    }
    expect((await pool.query("SELECT id FROM enquiries")).rows).toEqual([]);
  });

  it("waits for an email of one case before the next, so it never lands among the next one's", async () => {
    // Kept back as when every connection is taken: this email waits for the only one of a pool of its own.
    const narrow = new Pool({ connectionString: testUrl, application_name: fixtureSchema, max: 1, options: `-c search_path=${fixtureSchema}` });
    const taken = await narrow.connect();
    let clearing: Promise<void>;
    try {
      sendEmailAsync({ to: ORGANISER, subject: "Late", html: "<p>Late</p>" },
        { db: drizzle(narrow, { schema }), idempotencyKey: `enquiry-acknowledged:${randomUUID()}` });
      clearing = clearTheCaseBefore();
      // Time enough to empty the tables, were it not waiting. The email is let go after that and not before.
      await Promise.race([clearing, pool.query("SELECT pg_sleep(0.3)")]);
    } finally {
      taken.release();
    }
    await clearing;
    await nothingLeftRunning();
    await narrow.end();
    expect((await pool.query("SELECT recipient FROM email_sends")).rows).toEqual([]);
  });

  it("does not acknowledge the same enquiry twice", async () => {
    const enquiryId = await submitEnquiry();
    await waitForEmail(`enquiry-acknowledged:${enquiryId}`);
    const count = await pool.query<{ count: string }>(
      "SELECT count(*) AS count FROM email_sends WHERE idempotency_key = $1",
      [`enquiry-acknowledged:${enquiryId}`],
    );
    expect(count.rows[0]?.count).toBe("1");
  });
});
