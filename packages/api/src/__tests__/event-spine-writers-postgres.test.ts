import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  BookingSchema,
  DEFAULT_EVENT_PHASE_TEMPLATE,
  EnquiryEventResultSchema,
  VENUE_ACCESS_ENQUIRY_TYPE,
  type Booking,
  type EnquiryEventResult,
  type EnquiryStatus,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { bookingRoutes } from "../routes/bookings.js";
import { crmRoutes } from "../routes/crm.js";
import { enquiryRoutes } from "../routes/enquiries.js";
import { eventRoutes } from "../routes/events.js";
import { opportunityRoutes } from "../routes/opportunities.js";
import { quoteRoutes } from "../routes/quotes.js";
import { enquiryEventNaming, ensureEnquiryEvent } from "../services/enquiry-event.js";
import { createEventFor } from "../services/event-binding.js";
import { eventForNewDeal } from "../services/event-links.js";
import { readSpineInvariant, spineInvariantHolds } from "../services/event-spine-invariant.js";
import {
  deal as dealIn,
  enquiry as enquiryIn,
  event as eventIn,
  insertReview,
  link,
  openSpineDatabase,
  platformTarget,
  proposal as proposalIn,
  venue as venueIn,
  type SpineActor,
  type SpineDatabase,
  type SpineVenue,
} from "./helpers/event-spine-fixtures.js";

// ---------------------------------------------------------------------------
// The enquiry's own writer (the spine, part two): an enquiry gets its event
// the moment someone first works it (a reply that is not a turn-down, an
// approval, a viewing, a price), or when its team opens it as an event on
// purpose (POST /enquiries/:id/event).
//
// The writer decides as step 1 of the join of old records decides, apart
// from three departures its service header names (an enquiry already on the
// join's list, a link to a deleted event, an open enquiry nobody has worked
// that its team opens as an event on purpose): the enquiry's own link to a live
// event; else the one live event its held dates, deals and proposals reach;
// else the one its floor plan and its proposals with no event reach; else a
// new event, for an open enquiry. It never chooses among
// several events and never makes one while something of the enquiry's own
// reaches one: the link stays empty and the join lists the enquiry for a
// person. The join is the outside reference, so the cases that turn on it run
// the act, then the join, and assert both.
//
// A deal takes its event in the transaction that makes it: as the join's
// step 2 decides a deal, its enquiry's event; else, when its
// enquiry may become one, the one event the enquiry's records reach, or none
// while they reach several (the deal is still made), or one made for the
// enquiry and the deal together; else, for a draft, a request or no
// enquiry, one of its own. An event has one open deal.
//
// The suite runs on a throwaway database of its own (openSpineDatabase); the
// shared platform database is only the door to the cluster.
// ---------------------------------------------------------------------------

const target = platformTarget();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Saturday 9 August 2031, midnight UTC: far from any other fixture's dates. */
const SATURDAY = Date.parse("2031-08-09T00:00:00.000Z");
/** The suite's label, and the application name its pool connects as (openSpineDatabase prefixes "spine_"). */
const LABEL = "writers";
const APPLICATION_NAME = `spine_${LABEL}`;

const WAITS_ON_A_DEAL = {
  error: "This enquiry's event waits on a deal that has no event yet: an open deal of the enquiry's own, or the deal one of its proposals sits under. The nightly join of old records settles that deal, and this enquiry with it.",
  code: "ENQUIRY_EVENT_WAITS_ON_A_DEAL",
};

const SEVERAL_EVENTS = {
  error: "This enquiry's dates, deals, proposals or floor plan already reach more than one event, so a person needs to choose which. It will be on the list of joins to check.",
  code: "ENQUIRY_REACHES_SEVERAL_EVENTS",
};

/** An instant on the test Saturday (UTC). */
function at(hhmm: string, dayOffset = 0): string {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return new Date(SATURDAY + dayOffset * DAY + (hours ?? 0) * HOUR + (minutes ?? 0) * 60_000).toISOString();
}

function bearer(actor: SpineActor): { authorization: string } {
  return { authorization: `Bearer ${JSON.stringify({ ...actor, email: `${actor.id}@event-spine.invalid` })}` };
}

/** The hold quartet every option carries (roadmap N3). */
function hygiene(ownerUserId: string) {
  return {
    decisionAt: at("10:00", -45),
    ownerUserId,
    nextAction: "Call the couple about the date.",
    nextActionDueAt: at("10:00", -52),
  };
}

const DecisionReplySchema = z.object({ data: z.object({ eventId: z.uuid().nullable() }) });

/** A deal as the deal routes answer it (the row, whole). */
const DealSchema = z.object({ id: z.uuid(), eventId: z.uuid().nullable(), stage: z.string(), sourceEnquiryId: z.uuid().nullable() });
type Deal = z.infer<typeof DealSchema>;
/** POST /crm/from-enquiry/:id and POST /opportunities answer the deal under data.opportunity. */
const MadeDealSchema = z.object({ data: z.object({ opportunity: DealSchema }) });

const OPEN_DEAL_REFUSAL = "An open or won deal already stands for this enquiry's event, or an open one is waiting for it. Close or archive that one first, or make this deal without the enquiry.";
const REOPEN_REFUSAL = "This deal's event already has another open or won deal. Close or archive that one first.";

interface EventRowRead {
  readonly id: string;
  readonly name: string;
  readonly client_name: string | null;
  readonly event_type: string | null;
  readonly status: string;
  readonly starts_at: Date | null;
  readonly guest_count: number;
  readonly created_by: string | null;
  readonly fixture_source: string | null;
}

interface OpenQuestion { readonly reason: string; readonly resolved_at: Date | null }

describe.skipIf(target === undefined)("the spine's writers: an enquiry gets its event when someone first works it", () => {
  let spine: SpineDatabase;
  let pool: Pool;
  let server: FastifyInstance;

  beforeAll(async () => {
    spine = await openSpineDatabase(LABEL);
    pool = spine.pool;
    server = Fastify();
    await server.register(enquiryRoutes, { db: spine.db, prefix: "/enquiries" });
    await server.register(bookingRoutes, { db: spine.db, prefix: "/bookings" });
    await server.register(quoteRoutes, { db: spine.db, prefix: "/quotes" });
    await server.register(crmRoutes, { db: spine.db, prefix: "/crm" });
    await server.register(opportunityRoutes, { db: spine.db, prefix: "/opportunities" });
    await server.register(eventRoutes, { db: spine.db, prefix: "/events" });
    await server.ready();
  }, 180_000);
  // Closing the pool and dropping the migrated throwaway database (DROP DATABASE ... WITH (FORCE)) can pass
  // the 10 s default hook budget on a loaded runner, so the clean-up has its own.
  afterAll(async () => { await server?.close(); await spine?.close(); }, 120_000);

  const venue = (label: string): Promise<SpineVenue> => venueIn(pool, label);
  const datelessEvent = (venueId: string, name: string): Promise<string> => eventIn(pool, venueId, name);

  /** An enquiry of the venue: sent, for a wedding, unless told otherwise. */
  async function enquiry(
    v: SpineVenue,
    facts: { readonly state?: EnquiryStatus; readonly eventType?: string | null; readonly name?: string } = {},
  ): Promise<string> {
    const id = await enquiryIn(pool, v.venueId, facts.state ?? "submitted", facts.eventType === undefined ? "wedding" : facts.eventType);
    if (facts.name !== undefined) await pool.query("UPDATE enquiries SET name = $2 WHERE id = $1", [id, facts.name]);
    return id;
  }

  async function post(actor: SpineActor, url: string, body?: Record<string, unknown>): Promise<LightMyRequestResponse> {
    return server.inject({ method: "POST", url, headers: bearer(actor), ...(body === undefined ? {} : { payload: body }) });
  }

  const reportReply = (v: SpineVenue, enquiryId: string): Promise<LightMyRequestResponse> =>
    post(v.admin, `/enquiries/${enquiryId}/first-response`, { channel: "email" });
  const decide = (v: SpineVenue, enquiryId: string, status: "approved" | "rejected"): Promise<LightMyRequestResponse> =>
    post(v.admin, `/enquiries/${enquiryId}/transition`, { status });
  const openAsEvent = (actor: SpineActor, enquiryId: string): Promise<LightMyRequestResponse> =>
    post(actor, `/enquiries/${enquiryId}/event`);
  const bookViewing = (v: SpineVenue, enquiryId: string, day: number): Promise<LightMyRequestResponse> =>
    post(v.admin, "/bookings/viewings", { enquiryId, spaceId: v.rooms.saloon, startsAt: at("11:00", day), endsAt: at("11:30", day) });
  const priceQuote = (
    v: SpineVenue,
    links: { readonly enquiryId: string; readonly opportunityId?: string; readonly proposalId?: string },
  ): Promise<LightMyRequestResponse> =>
    post(v.admin, "/quotes", {
      venueId: v.venueId, ...links, name: "Fixture quote", currency: "GBP",
      lineItems: [{ description: "Room hire", quantity: 1, unitAmountMinor: 150_000 }],
    });

  async function holdFromEnquiry(v: SpineVenue, enquiryId: string, day = 0): Promise<Booking> {
    const response = await post(v.admin, "/bookings/from-enquiry", {
      enquiryId, spaceId: v.rooms.hall, startsAt: at("18:00", day), endsAt: at("23:00", day), ...hygiene(v.admin.id),
    });
    expect(response.statusCode, response.body).toBe(201);
    return BookingSchema.parse(response.json<{ data: unknown }>().data);
  }

  function opened(response: LightMyRequestResponse): EnquiryEventResult {
    expect(response.statusCode, response.body).toBe(200);
    return EnquiryEventResultSchema.parse(response.json<{ data: unknown }>().data);
  }

  async function enquiryRow(enquiryId: string): Promise<{ readonly event_id: string | null; readonly state: string; readonly first_response_at: Date | null }> {
    const [row] = (await pool.query<{ event_id: string | null; state: string; first_response_at: Date | null }>(
      "SELECT event_id, state, first_response_at FROM enquiries WHERE id = $1", [enquiryId])).rows;
    if (row === undefined) throw new Error("Missing enquiry");
    return row;
  }

  async function enquiryEvent(enquiryId: string): Promise<string | null> {
    return (await enquiryRow(enquiryId)).event_id;
  }

  async function eventRow(id: string | null): Promise<EventRowRead> {
    if (id === null) throw new Error("No event");
    const [row] = (await pool.query<EventRowRead>(`SELECT id, name, client_name, event_type, status, starts_at, guest_count,
      created_by, fixture_source FROM events WHERE id = $1`, [id])).rows;
    if (row === undefined) throw new Error("Missing event");
    return row;
  }

  async function eventCount(venueId: string): Promise<number> {
    const [row] = (await pool.query<{ count: number }>("SELECT count(*)::int AS count FROM events WHERE venue_id = $1", [venueId])).rows;
    return row?.count ?? 0;
  }

  async function phaseCount(eventId: string): Promise<number> {
    const [row] = (await pool.query<{ count: number }>("SELECT count(*)::int AS count FROM event_phases WHERE event_id = $1", [eventId])).rows;
    return row?.count ?? 0;
  }

  async function joinOldRecords(): Promise<void> {
    await pool.query("SELECT * FROM spine_join_old_records()");
  }

  async function questionsOn(subjectId: string, kind: "enquiry" | "opportunity" = "enquiry"): Promise<OpenQuestion[]> {
    return (await pool.query<OpenQuestion>(
      "SELECT reason, resolved_at FROM event_link_reviews WHERE subject_kind = $2 AND subject_id = $1 ORDER BY created_at",
      [subjectId, kind],
    )).rows;
  }

  /** How many joins the join of old records has recorded for the enquiry (or the deal). */
  async function joinsRecordedFor(subjectId: string, kind: "enquiry" | "opportunity" = "enquiry"): Promise<number> {
    const [row] = (await pool.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM event_link_joins WHERE subject_kind = $2 AND subject_id = $1", [subjectId, kind])).rows;
    return row?.count ?? 0;
  }

  /** An interest-only booking of the enquiry in an event, written straight into the table (as an import would). */
  async function interestIn(v: SpineVenue, enquiryId: string, eventId: string, room: string): Promise<void> {
    await pool.query(`INSERT INTO bookings (venue_id, space_id, kind, title, starts_at, ends_at, event_id, enquiry_id, created_by)
      VALUES ($1, $2, 'prospect', 'Interest only', $3, $4, $5, $6, $7)`,
    [v.venueId, room, at("12:00", 3), at("14:00", 3), eventId, enquiryId, v.admin.id]);
  }

  /** A floor plan of the venue, linked to each of the events. */
  async function planOf(v: SpineVenue, eventIds: readonly string[]): Promise<string> {
    const [plan] = (await pool.query<{ id: string }>(
      "INSERT INTO configurations (space_id, venue_id, name, layout_style) VALUES ($1, $2, 'Fixture plan', 'dinner-rounds') RETURNING id",
      [v.rooms.hall, v.venueId],
    )).rows;
    if (plan === undefined) throw new Error("Plan fixture missing");
    for (const eventId of eventIds) {
      await pool.query("INSERT INTO event_configuration_links (event_id, configuration_id, link_type) VALUES ($1, $2, 'source_configuration')",
        [eventId, plan.id]);
    }
    return plan.id;
  }

  /** The enquiry's floor plan, linked to each of the events. */
  async function planLinkedTo(v: SpineVenue, enquiryId: string, eventIds: readonly string[]): Promise<void> {
    await pool.query("UPDATE enquiries SET configuration_id = $1 WHERE id = $2", [await planOf(v, eventIds), enquiryId]);
  }

  /** A sent proposal of the enquiry with no event, whose deposit request in force names the event. */
  async function proposalAskingDepositFor(v: SpineVenue, enquiryId: string, eventId: string): Promise<string> {
    const proposalId = await proposalIn(pool, v.venueId, "sent", { enquiryId });
    await pool.query(`INSERT INTO proposal_deposit_requests (venue_id, proposal_id, event_id, proposal_version, proposal_version_hash, basis,
        quote_total_minor, amount_minor, currency)
      VALUES ($1, $2, $3, 1, $4, 'amount', 100000, 25000, 'GBP')`, [v.venueId, proposalId, eventId, "a".repeat(64)]);
    return proposalId;
  }

  async function proposalEvent(proposalId: string): Promise<string | null> {
    const [row] = (await pool.query<{ event_id: string | null }>("SELECT event_id FROM proposals WHERE id = $1", [proposalId])).rows;
    if (row === undefined) throw new Error("Missing proposal");
    return row.event_id;
  }

  /** An enquiry with no link whose held dates sit in two live events. */
  async function enquiryInTwoEvents(v: SpineVenue): Promise<string> {
    const enquiryId = await enquiry(v);
    await interestIn(v, enquiryId, await datelessEvent(v.venueId, "One event"), v.rooms.saloon);
    await interestIn(v, enquiryId, await datelessEvent(v.venueId, "Another event"), v.rooms.reception);
    return enquiryId;
  }

  async function blocked(count: number): Promise<void> {
    await expect.poll(async () => Number((await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
      [APPLICATION_NAME],
    )).rows[0]?.count), { timeout: 10_000 }).toBe(count);
  }

  /** Hold the enquiry row in another transaction, as `mode` locks it, while `run` works. */
  async function withLockedEnquiry(
    enquiryId: string,
    mode: "NO KEY UPDATE" | "KEY SHARE",
    run: (client: PoolClient) => Promise<void>,
  ): Promise<void> {
    const client = await pool.connect();
    await client.query("BEGIN");
    try {
      await client.query(`SELECT id FROM enquiries WHERE id = $1 FOR ${mode}`, [enquiryId]);
      await run(client);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  }

  // ---------------------------------------------------------------------------
  // The writer decides as the join decides, never choosing among events.
  // Each case runs the act, then the join.

  it("a reply on an enquiry whose bookings sit in two events is recorded and makes no event; the join lists it", async () => {
    const v = await venue("two events, a reply");
    const enquiryId = await enquiryInTwoEvents(v);
    const before = await eventCount(v.venueId);

    const replied = await reportReply(v, enquiryId);
    expect(replied.statusCode, replied.body).toBe(200);
    expect((await enquiryRow(enquiryId)).first_response_at).not.toBeNull();
    expect(await eventCount(v.venueId)).toBe(before);
    expect(await enquiryEvent(enquiryId)).toBeNull();

    await joinOldRecords();
    expect(await questionsOn(enquiryId)).toEqual([{ reason: "reaches_many_events", resolved_at: null }]);
    expect(await enquiryEvent(enquiryId)).toBeNull();
  });

  it("opening an enquiry as an event while the join is to settle an open deal of it with it is refused in those words and makes nothing; the join then settles both", async () => {
    const v = await venue("waits on a deal, opened");
    // Worked and open, and nothing of its own reaches an event, but an open deal of its own has no event yet.
    const enquiryId = await enquiry(v);
    const own = await dealIn(pool, v.venueId, "qualified", enquiryId);
    // Its reply, which gives an enquiry its event as a side effect, abstains here without a word.
    expect((await reportReply(v, enquiryId)).statusCode).toBeLessThan(300);
    expect(await enquiryEvent(enquiryId)).toBeNull();
    const before = await eventCount(v.venueId);

    const response = await openAsEvent(v.admin, enquiryId);
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json<unknown>()).toEqual(WAITS_ON_A_DEAL);
    expect(await eventCount(v.venueId)).toBe(before);
    expect(await enquiryEvent(enquiryId)).toBeNull();

    // The join decides the deal and the enquiry together: one event for both.
    await joinOldRecords();
    const madeForBoth = await enquiryEvent(enquiryId);
    expect(madeForBoth).not.toBeNull();
    const [ownRow] = (await pool.query<{ event_id: string | null }>("SELECT event_id FROM opportunities WHERE id = $1", [own])).rows;
    expect(ownRow?.event_id).toBe(madeForBoth);
    expect(await eventCount(v.venueId)).toBe(before + 1);
  });

  it("opening that enquiry as an event is refused and makes nothing; the join lists it", async () => {
    const v = await venue("two events, opened");
    const enquiryId = await enquiryInTwoEvents(v);
    const before = await eventCount(v.venueId);

    const response = await openAsEvent(v.admin, enquiryId);
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json<unknown>()).toEqual(SEVERAL_EVENTS);
    expect(await eventCount(v.venueId)).toBe(before);
    expect(await enquiryEvent(enquiryId)).toBeNull();

    await joinOldRecords();
    expect(await questionsOn(enquiryId)).toEqual([{ reason: "reaches_many_events", resolved_at: null }]);
    expect(await enquiryEvent(enquiryId)).toBeNull();
  });

  it("an approval and a quote on an enquiry whose bookings sit in two events are still recorded, and make no event; the join lists both", async () => {
    const v = await venue("two events, approval and quote");
    const approved = await enquiryInTwoEvents(v);
    await pool.query("UPDATE enquiries SET state = 'under_review' WHERE id = $1", [approved]);
    const priced = await enquiryInTwoEvents(v);
    const before = await eventCount(v.venueId);

    const approval = await decide(v, approved, "approved");
    expect(approval.statusCode, approval.body).toBe(200);
    expect(DecisionReplySchema.parse(approval.json<unknown>()).data.eventId).toBeNull();
    expect(await enquiryRow(approved)).toMatchObject({ state: "approved", event_id: null });

    const quote = await priceQuote(v, { enquiryId: priced });
    expect(quote.statusCode, quote.body).toBe(201);
    const [quoted] = (await pool.query<{ count: number }>("SELECT count(*)::int AS count FROM quotes WHERE enquiry_id = $1", [priced])).rows;
    expect(quoted?.count).toBe(1);
    expect(await enquiryEvent(priced)).toBeNull();
    expect(await eventCount(v.venueId)).toBe(before);

    await joinOldRecords();
    for (const enquiryId of [approved, priced]) {
      expect(await questionsOn(enquiryId)).toEqual([{ reason: "reaches_many_events", resolved_at: null }]);
      expect(await enquiryEvent(enquiryId)).toBeNull();
    }
  });

  it("an enquiry whose one deal sits in an event joins that event and makes none; the join changes nothing for it", async () => {
    const v = await venue("one deal's event");
    const dealsEvent = await datelessEvent(v.venueId, "The deal's event");
    const replied = await enquiry(v);
    await link(pool, "opportunities", await dealIn(pool, v.venueId, "qualified", replied), dealsEvent);
    const twin = await enquiry(v);
    const twinsEvent = await datelessEvent(v.venueId, "The twin's deal's event");
    await link(pool, "opportunities", await dealIn(pool, v.venueId, "qualified", twin), twinsEvent);
    const before = await eventCount(v.venueId);

    // Through a reply.
    const response = await reportReply(v, replied);
    expect(response.statusCode, response.body).toBe(200);
    expect(await enquiryEvent(replied)).toBe(dealsEvent);
    // And opened on purpose: the event it reaches, not made.
    expect(opened(await openAsEvent(v.admin, twin))).toEqual({ enquiryId: twin, eventId: twinsEvent, created: false });
    expect(await eventCount(v.venueId)).toBe(before);

    await joinOldRecords();
    for (const [enquiryId, eventId] of [[replied, dealsEvent], [twin, twinsEvent]] as const) {
      expect(await questionsOn(enquiryId)).toEqual([]);
      expect(await joinsRecordedFor(enquiryId)).toBe(0);
      expect(await enquiryEvent(enquiryId)).toBe(eventId);
    }
    expect(await eventCount(v.venueId)).toBe(before);
  });

  it("a reply on an enquiry whose bookings sit in one event while its floor plan is linked to another makes no event; the join says the paths disagree", async () => {
    const v = await venue("paths disagree");
    const enquiryId = await enquiry(v);
    await interestIn(v, enquiryId, await datelessEvent(v.venueId, "Where the dates are"), v.rooms.saloon);
    await planLinkedTo(v, enquiryId, [await datelessEvent(v.venueId, "Where the plan is")]);
    const before = await eventCount(v.venueId);

    const replied = await reportReply(v, enquiryId);
    expect(replied.statusCode, replied.body).toBe(200);
    expect(await eventCount(v.venueId)).toBe(before);
    expect(await enquiryEvent(enquiryId)).toBeNull();

    await joinOldRecords();
    expect(await questionsOn(enquiryId)).toEqual([{ reason: "paths_disagree", resolved_at: null }]);
    expect(await enquiryEvent(enquiryId)).toBeNull();
  });

  it("an enquiry reached only through its floor plan joins the plan's one event, and through two is refused; the join agrees with both", async () => {
    const v = await venue("plan only");
    const planned = await enquiry(v);
    const plansEvent = await datelessEvent(v.venueId, "The plan's event");
    await planLinkedTo(v, planned, [plansEvent]);
    const twice = await enquiry(v);
    await planLinkedTo(v, twice, [await datelessEvent(v.venueId, "First plan event"), await datelessEvent(v.venueId, "Second plan event")]);
    const before = await eventCount(v.venueId);

    expect(opened(await openAsEvent(v.admin, planned))).toEqual({ enquiryId: planned, eventId: plansEvent, created: false });
    const refused = await openAsEvent(v.admin, twice);
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json<unknown>()).toEqual(SEVERAL_EVENTS);
    expect(await eventCount(v.venueId)).toBe(before);

    await joinOldRecords();
    expect(await questionsOn(planned)).toEqual([]);
    expect(await joinsRecordedFor(planned)).toBe(0);
    expect(await enquiryEvent(planned)).toBe(plansEvent);
    expect(await questionsOn(twice)).toEqual([{ reason: "reaches_many_events", resolved_at: null }]);
    expect(await enquiryEvent(twice)).toBeNull();
  });

  // What an enquiry's proposals with no event reach counts with its floor plan,
  // as the join counts it: through a proposal's deal's event, its deposit
  // request in force, or its own plan.

  it("a reply on an enquiry whose dates sit in one event, while a proposal of it with no event asks a deposit for another, is recorded and makes no event; the join lists it as paths that disagree", async () => {
    const v = await venue("reach, dates and a deposit request");
    const enquiryId = await enquiry(v);
    await interestIn(v, enquiryId, await datelessEvent(v.venueId, "Where the dates are"), v.rooms.saloon);
    await proposalAskingDepositFor(v, enquiryId, await datelessEvent(v.venueId, "Where the deposit is asked for"));
    const before = await eventCount(v.venueId);

    const replied = await reportReply(v, enquiryId);
    expect(replied.statusCode, replied.body).toBe(200);
    expect((await enquiryRow(enquiryId)).first_response_at).not.toBeNull();
    expect(await enquiryEvent(enquiryId)).toBeNull();
    expect(await eventCount(v.venueId)).toBe(before);

    await joinOldRecords();
    expect(await questionsOn(enquiryId)).toEqual([{ reason: "paths_disagree", resolved_at: null }]);
    expect(await enquiryEvent(enquiryId)).toBeNull();
  });

  it("opening as an event an enquiry whose floor plan is linked to one event, while a proposal of it with no event is sent on a plan linked to another, is refused and makes nothing; the join lists it", async () => {
    const v = await venue("reach, a plan and a proposal's plan");
    const enquiryId = await enquiry(v);
    await planLinkedTo(v, enquiryId, [await datelessEvent(v.venueId, "The enquiry's plan")]);
    await proposalIn(pool, v.venueId, "sent", { enquiryId, configurationId: await planOf(v, [await datelessEvent(v.venueId, "The proposal's plan")]) });
    const before = await eventCount(v.venueId);

    const response = await openAsEvent(v.admin, enquiryId);
    expect(response.statusCode, response.body).toBe(409);
    expect(response.json<unknown>()).toEqual(SEVERAL_EVENTS);
    expect(await enquiryEvent(enquiryId)).toBeNull();
    expect(await eventCount(v.venueId)).toBe(before);

    await joinOldRecords();
    expect(await questionsOn(enquiryId)).toEqual([{ reason: "reaches_many_events", resolved_at: null }]);
    expect(await enquiryEvent(enquiryId)).toBeNull();
  });

  it("an approval of an enquiry whose proposals with no event ask deposits for two events is recorded and makes no event; the join lists it", async () => {
    const v = await venue("reach, two deposit requests");
    const enquiryId = await enquiry(v, { state: "under_review" });
    await proposalAskingDepositFor(v, enquiryId, await datelessEvent(v.venueId, "First asked for"));
    await proposalAskingDepositFor(v, enquiryId, await datelessEvent(v.venueId, "Second asked for"));
    const before = await eventCount(v.venueId);

    const approval = await decide(v, enquiryId, "approved");
    expect(approval.statusCode, approval.body).toBe(200);
    expect(DecisionReplySchema.parse(approval.json<unknown>()).data.eventId).toBeNull();
    expect((await enquiryRow(enquiryId)).state).toBe("approved");
    expect(await enquiryEvent(enquiryId)).toBeNull();
    expect(await eventCount(v.venueId)).toBe(before);

    await joinOldRecords();
    expect(await questionsOn(enquiryId)).toEqual([{ reason: "reaches_many_events", resolved_at: null }]);
    expect(await enquiryEvent(enquiryId)).toBeNull();
  });

  it("a quote for an enquiry whose one proposal with no event reaches an event through its deal joins that event and makes none; the join then files the proposal there", async () => {
    const v = await venue("reach, a proposal's deal");
    const enquiryId = await enquiry(v);
    const reached = await datelessEvent(v.venueId, "The proposal's deal's event");
    const pastDeal = await dealIn(pool, v.venueId, "lost");
    await link(pool, "opportunities", pastDeal, reached);
    const proposalId = await proposalIn(pool, v.venueId, "sent", { enquiryId, opportunityId: pastDeal });
    const before = await eventCount(v.venueId);

    const quoted = await priceQuote(v, { enquiryId });
    expect(quoted.statusCode, quoted.body).toBe(201);
    expect(await enquiryEvent(enquiryId)).toBe(reached);
    expect(await eventCount(v.venueId)).toBe(before);

    await joinOldRecords();
    expect(await questionsOn(enquiryId)).toEqual([]);
    expect(await enquiryEvent(enquiryId)).toBe(reached);
    expect(await proposalEvent(proposalId)).toBe(reached);
  });

  it("opening as an event a withdrawn enquiry whose one proposal with no event asks a deposit for an event joins that event, as the join joins it whatever its state", async () => {
    const v = await venue("reach, closed, a deposit request");
    const enquiryId = await enquiry(v, { state: "withdrawn" });
    const asked = await datelessEvent(v.venueId, "Asked for");
    await proposalAskingDepositFor(v, enquiryId, asked);
    const before = await eventCount(v.venueId);

    expect(opened(await openAsEvent(v.admin, enquiryId))).toEqual({ enquiryId, eventId: asked, created: false });
    expect(await enquiryEvent(enquiryId)).toBe(asked);
    expect(await eventCount(v.venueId)).toBe(before);

    await joinOldRecords();
    expect(await questionsOn(enquiryId)).toEqual([]);
    expect(await enquiryEvent(enquiryId)).toBe(asked);
  });

  // ---------------------------------------------------------------------------
  // The acts that work an enquiry.

  it("a reply reported on an open enquiry makes its event, once", async () => {
    const v = await venue("a reply makes it");
    const enquiryId = await enquiry(v, { name: "Iona Reid" });
    for (const response of [await reportReply(v, enquiryId), await reportReply(v, enquiryId)]) {
      expect(response.statusCode, response.body).toBe(200);
    }
    const eventId = await enquiryEvent(enquiryId);
    expect(await eventRow(eventId)).toMatchObject({
      status: "draft", starts_at: null, guest_count: 0, name: "Iona Reid — Wedding", client_name: "Iona Reid",
      event_type: "wedding", created_by: v.admin.id,
    });
    if (eventId === null) throw new Error("No event");
    expect(await phaseCount(eventId)).toBe(DEFAULT_EVENT_PHASE_TEMPLATE.length);
    expect(await eventCount(v.venueId)).toBe(1);

    await joinOldRecords();
    expect(await questionsOn(enquiryId)).toEqual([]);
    expect(await joinsRecordedFor(enquiryId)).toBe(0);
    expect(await eventCount(v.venueId)).toBe(1);
  });

  it("an approval makes the event; a turn-down makes none", async () => {
    const v = await venue("decisions");
    const approved = await enquiry(v, { state: "under_review" });
    const rejected = await enquiry(v, { state: "under_review" });

    const approval = await decide(v, approved, "approved");
    expect(approval.statusCode, approval.body).toBe(200);
    const eventId = await enquiryEvent(approved);
    expect(eventId).not.toBeNull();
    // The venue's team reads the event the decision filed the enquiry under.
    expect(DecisionReplySchema.parse(approval.json<unknown>()).data.eventId).toBe(eventId);

    const rejection = await decide(v, rejected, "rejected");
    expect(rejection.statusCode, rejection.body).toBe(200);
    expect(await enquiryEvent(rejected)).toBeNull();
    expect(await eventCount(v.venueId)).toBe(1);

    await joinOldRecords();
    expect(await questionsOn(approved)).toEqual([]);
    expect(await questionsOn(rejected)).toEqual([]);
    expect(await enquiryEvent(rejected)).toBeNull();
  });

  it("a reply reported on a turned-down enquiry is recorded and makes none", async () => {
    const v = await venue("turned down");
    const enquiryId = await enquiry(v, { state: "rejected" });
    const replied = await reportReply(v, enquiryId);
    expect(replied.statusCode, replied.body).toBe(200);
    expect((await enquiryRow(enquiryId)).first_response_at).not.toBeNull();
    expect(await enquiryEvent(enquiryId)).toBeNull();
    expect(await eventCount(v.venueId)).toBe(0);
  });

  it("an access request never becomes an event", async () => {
    const v = await venue("access request");
    const enquiryId = await enquiry(v, { eventType: VENUE_ACCESS_ENQUIRY_TYPE });
    const replied = await reportReply(v, enquiryId);
    expect(replied.statusCode, replied.body).toBe(200);
    expect(await enquiryEvent(enquiryId)).toBeNull();
    expect(await eventCount(v.venueId)).toBe(0);
  });

  it("a reply reported as the enquiry is turned down makes no event when the turn-down commits first", async () => {
    const v = await venue("reply against turn-down");
    /** Both requests wait on the enquiry, `first` ahead of `second`, then run in that order. */
    async function inOrder(enquiryId: string, first: () => Promise<LightMyRequestResponse>, second: () => Promise<LightMyRequestResponse>): Promise<void> {
      await withLockedEnquiry(enquiryId, "NO KEY UPDATE", async (client) => {
        const ahead = first();
        await blocked(1);
        const behind = second();
        await blocked(2);
        await client.query("COMMIT");
        for (const response of await Promise.all([ahead, behind])) expect(response.statusCode, response.body).toBe(200);
      });
      expect((await enquiryRow(enquiryId)).state).toBe("rejected");
    }

    // The turn-down commits first: the reply is recorded, and no event is made.
    const turnedDownFirst = await enquiry(v, { state: "under_review" });
    await inOrder(turnedDownFirst, () => decide(v, turnedDownFirst, "rejected"), () => reportReply(v, turnedDownFirst));
    expect((await enquiryRow(turnedDownFirst)).first_response_at).not.toBeNull();
    expect(await enquiryEvent(turnedDownFirst)).toBeNull();

    // The reply commits first: it makes the event, and the turn-down after it leaves the link (never emptied).
    const repliedFirst = await enquiry(v, { state: "under_review" });
    await inOrder(repliedFirst, () => reportReply(v, repliedFirst), () => decide(v, repliedFirst, "rejected"));
    expect(await enquiryEvent(repliedFirst)).not.toBeNull();

    // At the same moment, ten rounds: both always answer, never a 500.
    for (let round = 0; round < 10; round += 1) {
      const enquiryId = await enquiry(v, { state: "under_review" });
      for (const response of await Promise.all([reportReply(v, enquiryId), decide(v, enquiryId, "rejected")])) {
        expect(response.statusCode, response.body).toBe(200);
      }
      expect((await enquiryRow(enquiryId)).state).toBe("rejected");
    }
  }, 60_000);

  it("a reply is recorded while another writer holds a key share on the enquiry", async () => {
    const v = await venue("key share");
    const enquiryId = await enquiry(v);
    // A writer that has inserted a row referencing the enquiry (a viewing,
    // a quote) holds a key share on it until it commits; the reply's lock on
    // the enquiry does not wait for it.
    await withLockedEnquiry(enquiryId, "KEY SHARE", async () => {
      const replied = await reportReply(v, enquiryId);
      expect(replied.statusCode, replied.body).toBe(200);
    });
    expect(await enquiryEvent(enquiryId)).not.toBeNull();
  }, 30_000);

  it("a viewing makes the enquiry's event and has none itself", async () => {
    const v = await venue("a viewing");
    const enquiryId = await enquiry(v);
    const response = await bookViewing(v, enquiryId, 1);
    expect(response.statusCode, response.body).toBe(201);
    const viewing = BookingSchema.parse(response.json<{ data: unknown }>().data);
    expect(viewing.kind).toBe("viewing");
    expect(viewing.eventId).toBeNull();
    expect(await enquiryEvent(enquiryId)).not.toBeNull();
    expect(await eventCount(v.venueId)).toBe(1);

    await joinOldRecords();
    expect(await questionsOn(enquiryId)).toEqual([]);
    expect(await eventCount(v.venueId)).toBe(1);
  });

  it("two viewings booked at once for one enquiry both finish, on one event", async () => {
    const v = await venue("two viewings");
    const enquiryId = await enquiry(v);
    for (const response of await Promise.all([bookViewing(v, enquiryId, 1), bookViewing(v, enquiryId, 2)])) {
      expect(response.statusCode, response.body).toBe(201);
    }
    expect(await enquiryEvent(enquiryId)).not.toBeNull();
    expect(await eventCount(v.venueId)).toBe(1);
  });

  it("a quote priced for an enquiry makes its event; with an open deal of its own that has no event, it leaves the enquiry to the join, which settles both", async () => {
    const v = await venue("a quote");
    const alone = await enquiry(v);
    const withDeal = await enquiry(v);
    const dealId = await dealIn(pool, v.venueId, "qualified", withDeal);
    for (const response of [await priceQuote(v, { enquiryId: alone }), await priceQuote(v, { enquiryId: withDeal, opportunityId: dealId })]) {
      expect(response.statusCode, response.body).toBe(201);
    }
    // The join settles the open deal, and the enquiry with it: the quote writes no event there.
    expect(await enquiryEvent(alone)).not.toBeNull();
    expect(await enquiryEvent(withDeal)).toBeNull();
    expect(await eventCount(v.venueId)).toBe(1);

    await joinOldRecords();
    expect(await questionsOn(alone)).toEqual([]);
    expect(await questionsOn(withDeal)).toEqual([]);
    const settled = await enquiryEvent(withDeal);
    expect(settled).not.toBeNull();
    expect(settled).not.toBe(await enquiryEvent(alone));
    const [dealRow] = (await pool.query<{ event_id: string | null }>("SELECT event_id FROM opportunities WHERE id = $1", [dealId])).rows;
    expect(dealRow?.event_id).toBe(settled);
    expect(await eventCount(v.venueId)).toBe(2);
  });

  it("a quote naming a proposal waits on the proposal before taking its enquiry, so a proposal being sent never deadlocks with it", async () => {
    const v = await venue("quote against a send");
    const enquiryId = await enquiry(v);
    const proposalId = await proposalIn(pool, v.venueId, "draft", { enquiryId });
    const sender = await pool.connect();
    let quoted: Promise<LightMyRequestResponse> | undefined;
    let waiting: readonly { readonly query: string; readonly blockers: readonly number[] }[] = [];
    let senderPid = 0;
    try {
      // As a send does (proposals.ts): the proposal FOR UPDATE, then its enquiry's first reply stamped.
      await sender.query("BEGIN");
      senderPid = (await sender.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid ?? 0;
      await sender.query("SELECT id FROM proposals WHERE id = $1 FOR UPDATE", [proposalId]);
      quoted = priceQuote(v, { enquiryId, proposalId });
      await blocked(1);
      waiting = (await pool.query<{ query: string; blockers: number[] }>(
        "SELECT query, pg_blocking_pids(pid) AS blockers FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
        [APPLICATION_NAME],
      )).rows;
      // The quote has not taken the enquiry, so the send's stamp does not wait on it.
      await sender.query(`UPDATE enquiries SET first_response_at = now(), first_response_by = $2, first_response_channel = 'email',
        first_response_recorded_at = now() WHERE id = $1`, [enquiryId, v.admin.id]);
      await sender.query("COMMIT");
    } catch (error) {
      await sender.query("ROLLBACK");
      // The quote request is never left running into the next case: it is
      // settled here, whatever it answers, before the failure is passed on.
      await quoted?.catch(() => undefined);
      throw error;
    } finally {
      sender.release();
    }
    const response = await quoted;
    // Both finish: the send committed above, and the quote is made, never a 500.
    expect(response?.statusCode, response?.body).toBe(201);
    // What the quote waited on: the proposal's key share, held up by the send alone.
    expect(waiting).toHaveLength(1);
    expect(waiting[0]?.query).toMatch(/from "proposals" .* for key share/u);
    expect(waiting[0]?.blockers).toEqual([senderPid]);
    expect((await enquiryRow(enquiryId)).first_response_at).not.toBeNull();
    expect(await enquiryEvent(enquiryId)).not.toBeNull();
  }, 30_000);

  it("names an enquiry's event as its first hold would be titled", async () => {
    expect(enquiryEventNaming({ name: "Iona Reid", email: "iona@example.test", guestPhone: null, eventType: "wedding" }))
      .toEqual({ title: "Iona Reid — Wedding", clientName: "Iona Reid" });
    expect(enquiryEventNaming({ name: " ", email: "iona@example.test", guestPhone: null, eventType: null }))
      .toEqual({ title: "iona@example.test", clientName: null });
    // A hold made through the route carries that title, and its event the same name and client as one a reply makes.
    const v = await venue("named alike");
    const held = await enquiry(v, { name: "Iona Reid" });
    const hold = await holdFromEnquiry(v, held);
    expect(hold.title).toBe("Iona Reid — Wedding");
    const replied = await enquiry(v, { name: "Iona Reid" });
    expect((await reportReply(v, replied)).statusCode).toBe(200);
    const fromHold = await eventRow(hold.eventId);
    const fromReply = await eventRow(await enquiryEvent(replied));
    expect({ name: fromReply.name, client_name: fromReply.client_name }).toEqual({ name: fromHold.name, client_name: fromHold.client_name });
  });

  // The hold route's own naming (POST /bookings/from-enquiry given no title):
  // the hold's title and its new event's client name, pinned as they stand.
  // -- The live writers beside the join's run, each order (as the bind's two cases in event-spine-bind-postgres) --

  /** An open, worked enquiry with an open deal of its own whose sent proposal, naming no enquiry, has a plan linked to
   *  one event: the join's step 2 joins that deal there (taking the enquiry FOR SHARE first), and the enquiry follows. */
  async function enquiryWithDealReaching(v: SpineVenue): Promise<{ readonly enquiryId: string; readonly dealId: string; readonly reached: string }> {
    const enquiryId = await enquiry(v);
    await pool.query("UPDATE enquiries SET first_response_at = now(), first_response_channel = 'email', first_response_recorded_at = now() WHERE id = $1", [enquiryId]);
    const dealId = await dealIn(pool, v.venueId, "qualified", enquiryId);
    const reached = await datelessEvent(v.venueId, "The event the deal's proposal reaches");
    const [planRow] = (await pool.query<{ id: string }>(
      "INSERT INTO configurations (space_id, venue_id, name, layout_style) VALUES ($1, $2, 'Fixture plan', 'dinner-rounds') RETURNING id",
      [v.rooms.hall, v.venueId])).rows;
    if (planRow === undefined) throw new Error("Plan fixture missing");
    const plan = planRow.id;
    await pool.query("INSERT INTO event_configuration_links (event_id, configuration_id, link_type) VALUES ($1, $2, 'source_configuration')", [reached, plan]);
    await proposalIn(pool, v.venueId, "sent", { opportunityId: dealId, configurationId: plan });
    return { enquiryId, dealId, reached };
  }

  async function dealEventOf(dealId: string): Promise<string | null> {
    return (await pool.query<{ event_id: string | null }>("SELECT event_id FROM opportunities WHERE id = $1", [dealId])).rows[0]?.event_id ?? null;
  }

  async function listedNow(venueId: string): Promise<number> {
    return Number((await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM event_link_reviews WHERE venue_id = $1 AND resolved_at IS NULL", [venueId])).rows[0]?.count);
  }

  /** Passes once a statement of the suite's pool like `pattern` waits on a lock; fails, as an assertion, when none does in time. */
  async function waitsOnLock(pattern: string): Promise<void> {
    const waiting = async (): Promise<number> => Number((await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock' AND query ILIKE $2",
      [APPLICATION_NAME, pattern],
    )).rows[0]?.count);
    // Read every 25 ms for up to 10 s, then asserted (expect.poll's own time-out is a plain error, not an assertion).
    const until = Date.now() + 10_000;
    let seen = await waiting();
    while (seen < 1 && Date.now() < until) {
      await new Promise((resolve) => { setTimeout(resolve, 25); });
      seen = await waiting();
    }
    expect(seen, `statements like ${pattern} waiting on a lock`).toBeGreaterThanOrEqual(1);
  }

  /** One run of the join on `on`, its backend watched until the run returns for a lock it is not granted. */
  async function watchedJoin(on: PoolClient): Promise<{ readonly dealsSkipped: number; readonly ungranted: number }> {
    const pid = Number((await on.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid);
    let done = false;
    let ungranted = 0;
    const running = on.query<{ deals_skipped: number }>("SELECT * FROM spine_join_old_records()").finally(() => { done = true; });
    while (!done) {
      const seen = Number((await pool.query<{ count: string }>(
        "SELECT count(*)::text AS count FROM pg_locks WHERE pid = $1 AND NOT granted", [pid])).rows[0]?.count);
      ungranted = Math.max(ungranted, seen);
      await new Promise((resolve) => { setTimeout(resolve, 10); });
    }
    const [row] = (await running).rows;
    if (row === undefined) throw new Error("The join returned no row");
    return { dealsSkipped: row.deals_skipped, ungranted };
  }

  /** Runs `write` in a transaction it keeps open until `release` is called; resolves `held` with what it answered. */
  function heldWrite<T>(write: (tx: Database) => Promise<T>): { readonly held: Promise<T>; readonly done: Promise<T>; readonly release: () => void } {
    let answered: ((value: T) => void) | undefined;
    let release: (() => void) | undefined;
    const held = new Promise<T>((resolve) => { answered = resolve; });
    const released = new Promise<void>((resolve) => { release = resolve; });
    const done = spine.db.transaction(async (tx) => {
      const value = await write(tx);
      answered?.(value);
      await released;
      return value;
    });
    return { held: Promise.race([held, done.then((): never => { throw new Error("The write ended before it was held"); })]), done, release: () => release?.() };
  }

  it("the enquiry's writer holding an enquiry makes the join's run leave its open deal, counted, nothing listed; the writer, waiting on that deal, writes nothing; the next run puts the deal and the enquiry in one event", { timeout: 30_000 }, async () => {
    const v = await venue("the enquiry's writer first, the join beside it");
    const { enquiryId, dealId, reached } = await enquiryWithDealReaching(v);
    const write = heldWrite((tx) => ensureEnquiryEvent(tx, enquiryId, v.admin.id));
    const joiner = await pool.connect();
    try {
      expect(await write.held).toEqual({ ok: false, code: "ENQUIRY_EVENT_WAITS_ON_A_DEAL" });
      expect(await watchedJoin(joiner)).toEqual({ dealsSkipped: 1, ungranted: 0 });
      expect({ enquiry: await enquiryEvent(enquiryId), deal: await dealEventOf(dealId), listed: await listedNow(v.venueId) })
        .toEqual({ enquiry: null, deal: null, listed: 0 });
      write.release();
      await write.done;
      expect((await watchedJoin(joiner)).ungranted).toBe(0);
    } finally {
      write.release();
      joiner.release();
    }
    expect({ enquiry: await enquiryEvent(enquiryId), deal: await dealEventOf(dealId), listed: await listedNow(v.venueId) })
      .toEqual({ enquiry: reached, deal: reached, listed: 0 });
  });

  it("the enquiry's writer meeting the join's run waits on the enquiry the run holds until it commits, then answers the event the run put the enquiry and its deal in", { timeout: 30_000 }, async () => {
    const v = await venue("the join first, the enquiry's writer beside it");
    const { enquiryId, dealId, reached } = await enquiryWithDealReaching(v);
    const joiner = await pool.connect();
    let open = false;
    let writing: Promise<unknown> | null = null;
    try {
      await joiner.query("BEGIN");
      open = true;
      expect((await watchedJoin(joiner)).ungranted).toBe(0);
      writing = spine.db.transaction((tx) => ensureEnquiryEvent(tx, enquiryId, v.admin.id));
      await waitsOnLock(`%from "enquiries"%for no key update%`);
    } finally {
      if (open) await joiner.query("COMMIT");
      joiner.release();
    }
    if (writing === null) throw new Error("No write was made");
    expect(await writing).toEqual({ ok: true, eventId: reached, created: false });
    expect({ enquiry: await enquiryEvent(enquiryId), deal: await dealEventOf(dealId), listed: await listedNow(v.venueId) })
      .toEqual({ enquiry: reached, deal: reached, listed: 0 });
  });

  it("the deal's writer holding an enquiry (refused for its older open deal that waits) makes the join's run leave that deal, counted, nothing listed; the next run puts the deal and the enquiry in one event", { timeout: 30_000 }, async () => {
    const v = await venue("the deal's writer first, the join beside it");
    const { enquiryId, dealId, reached } = await enquiryWithDealReaching(v);
    const write = heldWrite((tx) => eventForNewDeal(tx, {
      id: randomUUID(), venueId: v.venueId, sourceEnquiryId: enquiryId, title: "A newer deal", eventType: null, createdBy: v.admin.id,
    }));
    const joiner = await pool.connect();
    try {
      expect(await write.held).toEqual({ ok: false, code: "EVENT_HAS_OPEN_DEAL", dealId });
      expect(await watchedJoin(joiner)).toEqual({ dealsSkipped: 1, ungranted: 0 });
      expect({ enquiry: await enquiryEvent(enquiryId), deal: await dealEventOf(dealId), listed: await listedNow(v.venueId) })
        .toEqual({ enquiry: null, deal: null, listed: 0 });
      write.release();
      await write.done;
      expect((await watchedJoin(joiner)).ungranted).toBe(0);
    } finally {
      write.release();
      joiner.release();
    }
    expect({ enquiry: await enquiryEvent(enquiryId), deal: await dealEventOf(dealId), listed: await listedNow(v.venueId) })
      .toEqual({ enquiry: reached, deal: reached, listed: 0 });
  });

  it("the deal's writer meeting the join's run waits on the enquiry the run holds until it commits, then is refused naming the open deal the run put in the enquiry's event", { timeout: 30_000 }, async () => {
    const v = await venue("the join first, the deal's writer beside it");
    const { enquiryId, dealId, reached } = await enquiryWithDealReaching(v);
    const joiner = await pool.connect();
    let open = false;
    let writing: Promise<unknown> | null = null;
    try {
      await joiner.query("BEGIN");
      open = true;
      expect((await watchedJoin(joiner)).ungranted).toBe(0);
      writing = spine.db.transaction((tx) => eventForNewDeal(tx, {
        id: randomUUID(), venueId: v.venueId, sourceEnquiryId: enquiryId, title: "A newer deal", eventType: null, createdBy: v.admin.id,
      }));
      await waitsOnLock(`%from "enquiries"%for no key update%`);
    } finally {
      if (open) await joiner.query("COMMIT");
      joiner.release();
    }
    if (writing === null) throw new Error("No write was made");
    expect(await writing).toEqual({ ok: false, code: "EVENT_HAS_OPEN_DEAL", dealId });
    expect({ enquiry: await enquiryEvent(enquiryId), deal: await dealEventOf(dealId), listed: await listedNow(v.venueId) })
      .toEqual({ enquiry: reached, deal: reached, listed: 0 });
  });

  describe("the hold route names a hold made from an enquiry", () => {
    /** A hold made from the enquiry with no title of its own, on its own day: its title and its event's client name. */
    async function holdNaming(v: SpineVenue, enquiryId: string, day: number): Promise<{ readonly title: string; readonly clientName: string | null }> {
      const hold = await holdFromEnquiry(v, enquiryId, day);
      return { title: hold.title, clientName: (await eventRow(hold.eventId)).client_name };
    }
    const emailOf = (enquiryId: string): string => `${enquiryId}@event-spine.invalid`;

    it("after a plain name and its occasion; a padded name is trimmed in the title and kept as stored for the client", async () => {
      const v = await venue("hold naming, plain");
      expect(await holdNaming(v, await enquiry(v, { name: "Iona Reid" }), 10)).toEqual({ title: "Iona Reid — Wedding", clientName: "Iona Reid" });
      expect(await holdNaming(v, await enquiry(v, { name: "  Iona Reid  " }), 11))
        .toEqual({ title: "Iona Reid — Wedding", clientName: "  Iona Reid  " });
    });

    it("after the email, with no client, when the name is an email address or blank", async () => {
      const v = await venue("hold naming, email");
      const ownEmail = await enquiry(v);
      await pool.query("UPDATE enquiries SET name = email WHERE id = $1", [ownEmail]);
      expect(await holdNaming(v, ownEmail, 12)).toEqual({ title: `${emailOf(ownEmail)} — Wedding`, clientName: null });
      const otherAddress = await enquiry(v, { name: "someone.else@example.test" });
      expect(await holdNaming(v, otherAddress, 13)).toEqual({ title: "someone.else@example.test — Wedding", clientName: null });
      const blank = await enquiry(v, { name: "   " });
      expect(await holdNaming(v, blank, 14)).toEqual({ title: `${emailOf(blank)} — Wedding`, clientName: null });
    });

    it("after the name alone when the occasion is blank or none", async () => {
      const v = await venue("hold naming, no occasion");
      expect(await holdNaming(v, await enquiry(v, { name: "Iona Reid", eventType: null }), 15)).toEqual({ title: "Iona Reid", clientName: "Iona Reid" });
      expect(await holdNaming(v, await enquiry(v, { name: "Iona Reid", eventType: "   " }), 16)).toEqual({ title: "Iona Reid", clientName: "Iona Reid" });
    });

    it("cut at a booking title's 200 characters when the name is long, the client keeping the whole name", async () => {
      const v = await venue("hold naming, long");
      const name = `Iona Reid-${"x".repeat(185)}`;
      expect(name).toHaveLength(195);
      expect(await holdNaming(v, await enquiry(v, { name }), 17)).toEqual({ title: `${name} — We`, clientName: name });
    });
  });

  it("opens an enquiry as an event; a second press returns the same one", async () => {
    const v = await venue("opened twice");
    const enquiryId = await enquiry(v);
    const first = opened(await openAsEvent(v.admin, enquiryId));
    const second = opened(await openAsEvent(v.admin, enquiryId));
    expect([first.created, second.created]).toEqual([true, false]);
    expect(second.eventId).toBe(first.eventId);
    expect(await enquiryEvent(enquiryId)).toBe(first.eventId);
    expect(await eventCount(v.venueId)).toBe(1);
  });

  it("refuses a draft, a request, a missing enquiry and another venue's team", async () => {
    const v = await venue("refusals");
    const other = await venue("another venue");
    const draft = await openAsEvent(v.admin, await enquiry(v, { state: "draft" }));
    expect(draft.statusCode, draft.body).toBe(422);
    expect(draft.json<unknown>()).toEqual({ error: "This enquiry has not been sent yet, so it cannot be opened as an event.", code: "ENQUIRY_NOT_SENT" });
    const request = await openAsEvent(v.admin, await enquiry(v, { eventType: VENUE_ACCESS_ENQUIRY_TYPE }));
    expect(request.statusCode, request.body).toBe(422);
    expect(request.json<unknown>()).toEqual({ error: "This request asks to book nothing, so it has no event.", code: "NOT_A_BOOKING_ENQUIRY" });
    expect((await openAsEvent(v.admin, randomUUID())).statusCode).toBe(404);
    const theirs = await enquiry(v);
    expect((await openAsEvent(other.admin, theirs)).statusCode).toBe(403);
    expect(await enquiryEvent(theirs)).toBeNull();
    expect(await eventCount(v.venueId)).toBe(0);
  });

  it("an enquiry named only by an email address gets an event named by its occasion", async () => {
    const v = await venue("named by email");
    const enquiryId = await enquiry(v);
    await pool.query("UPDATE enquiries SET name = email WHERE id = $1", [enquiryId]);
    const result = opened(await openAsEvent(v.admin, enquiryId));
    expect(result.created).toBe(true);
    expect(await eventRow(result.eventId)).toMatchObject({ name: "Wedding", client_name: null });
  });

  it("the first hold on a worked enquiry joins its event", async () => {
    const v = await venue("then a hold");
    const enquiryId = await enquiry(v);
    expect((await reportReply(v, enquiryId)).statusCode).toBe(200);
    const eventId = await enquiryEvent(enquiryId);
    expect(eventId).not.toBeNull();
    const hold = await holdFromEnquiry(v, enquiryId);
    expect(hold.eventId).toBe(eventId);
    expect(await enquiryEvent(enquiryId)).toBe(eventId);
    expect(await eventCount(v.venueId)).toBe(1);
  });

  // ---------------------------------------------------------------------------
  // The join's other cases.

  it("a closed enquiry is never given a new event: its viewing is still booked, and opening it is refused; the join makes none either", async () => {
    const v = await venue("closed");
    const rejected = await enquiry(v, { state: "rejected" });
    const viewing = await bookViewing(v, rejected, 1);
    expect(viewing.statusCode, viewing.body).toBe(201);
    expect(await enquiryEvent(rejected)).toBeNull();
    const withdrawn = await enquiry(v, { state: "withdrawn" });
    const refused = await openAsEvent(v.admin, withdrawn);
    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json<unknown>()).toEqual({ error: "This enquiry is closed, so it is not opened as an event.", code: "ENQUIRY_CLOSED" });
    expect(await eventCount(v.venueId)).toBe(0);

    await joinOldRecords();
    expect(await enquiryEvent(rejected)).toBeNull();
    expect(await enquiryEvent(withdrawn)).toBeNull();
    expect(await questionsOn(rejected)).toEqual([]);
    expect(await eventCount(v.venueId)).toBe(0);
  });

  it("a closed enquiry whose deal sits in an event is joined to it, as the join would", async () => {
    const v = await venue("closed, one deal");
    const archived = await enquiry(v, { state: "archived" });
    const dealsEvent = await datelessEvent(v.venueId, "The deal's event");
    await link(pool, "opportunities", await dealIn(pool, v.venueId, "won", archived), dealsEvent);
    expect(opened(await openAsEvent(v.admin, archived))).toEqual({ enquiryId: archived, eventId: dealsEvent, created: false });

    await joinOldRecords();
    expect(await questionsOn(archived)).toEqual([]);
    expect(await joinsRecordedFor(archived)).toBe(0);
  });

  it("an enquiry whose link names a deleted event gets a new one, and the link moves", async () => {
    const v = await venue("deleted link");
    const enquiryId = await enquiry(v);
    const gone = await datelessEvent(v.venueId, "Removed");
    await link(pool, "enquiries", enquiryId, gone);
    await pool.query("UPDATE events SET deleted_at = now() WHERE id = $1", [gone]);
    const result = opened(await openAsEvent(v.admin, enquiryId));
    expect(result.created).toBe(true);
    expect(result.eventId).not.toBe(gone);
    expect(await enquiryEvent(enquiryId)).toBe(result.eventId);
  });

  it("an enquiry on the join's list that reaches one event by the time it is worked joins it; the join then closes its question as joined", async () => {
    const v = await venue("listed, then worked");
    const enquiryId = await enquiry(v);
    const stays = await datelessEvent(v.venueId, "The event that stays");
    const left = await datelessEvent(v.venueId, "The event it leaves");
    await interestIn(v, enquiryId, stays, v.rooms.saloon);
    await interestIn(v, enquiryId, left, v.rooms.reception);
    await joinOldRecords();
    expect(await questionsOn(enquiryId)).toEqual([{ reason: "reaches_many_events", resolved_at: null }]);

    // Its booking in the second event is removed, so one event remains.
    await pool.query("UPDATE bookings SET deleted_at = now() WHERE enquiry_id = $1 AND event_id = $2", [enquiryId, left]);
    const events = await eventCount(v.venueId);

    // Unlike the join, the writer does not skip a listed enquiry: it decides on today's data.
    const replied = await reportReply(v, enquiryId);
    expect(replied.statusCode, replied.body).toBe(200);
    expect(await enquiryEvent(enquiryId)).toBe(stays);
    expect(await eventCount(v.venueId)).toBe(events);

    // The next run closes the question as joined, to that event, by nobody, and changes nothing else.
    await joinOldRecords();
    const questions = (await pool.query<{ reason: string; resolution: string | null; resolved_event_id: string | null; resolved_by: string | null; resolved: boolean }>(
      `SELECT reason, resolution, resolved_event_id, resolved_by, resolved_at IS NOT NULL AS resolved
         FROM event_link_reviews WHERE subject_kind = 'enquiry' AND subject_id = $1`, [enquiryId])).rows;
    expect(questions).toEqual([{ reason: "reaches_many_events", resolution: "joined", resolved_event_id: stays, resolved_by: null, resolved: true }]);
    expect(await joinsRecordedFor(enquiryId)).toBe(0);
    expect(await enquiryEvent(enquiryId)).toBe(stays);
    expect(await eventCount(v.venueId)).toBe(events);
  });

  it("an event made for an enquiry stores its occasion trimmed, a blank one as none, as the join stores it", async () => {
    const v = await venue("occasions");
    const madeWith = async (eventType: string | null): Promise<string | null> => (await eventRow(await createEventFor(spine.db, {
      venueId: v.venueId, title: "", eventType, startsAt: null, endsAt: null, createdBy: null,
    }))).event_type;
    expect(await madeWith("  Dinner dance  ")).toBe("Dinner dance");
    expect(await madeWith(" \t\n ")).toBeNull();
    expect(await madeWith(`  ${"y".repeat(100)}`)).toBe("y".repeat(80));
    // Cut by characters, as the column and the join count them, not by UTF-16 units.
    expect(await madeWith("\u{1F942}".repeat(81))).toBe("\u{1F942}".repeat(80));
    expect(await madeWith(null)).toBeNull();

    // Two enquiries alike, one opened here and one left to the join, store the same occasion and fixture marker.
    const padded = "  Dinner dance 　";
    const here = await enquiry(v, { eventType: padded });
    const byJoin = await enquiry(v, { eventType: padded });
    await pool.query("UPDATE enquiries SET fixture_source = 'spine-writers' WHERE id = ANY($1::uuid[])", [[here, byJoin]]);
    await pool.query(`UPDATE enquiries SET first_response_at = now(), first_response_by = $2, first_response_channel = 'email',
      first_response_recorded_at = now() WHERE id = $1`, [byJoin, v.admin.id]);
    const result = opened(await openAsEvent(v.admin, here));
    await joinOldRecords();
    const madeHere = await eventRow(result.eventId);
    const madeByJoin = await eventRow(await enquiryEvent(byJoin));
    expect(madeHere.id).not.toBe(madeByJoin.id);
    expect({ event_type: madeHere.event_type, fixture_source: madeHere.fixture_source })
      .toEqual({ event_type: madeByJoin.event_type, fixture_source: madeByJoin.fixture_source });
    expect(madeHere.event_type).toBe("Dinner dance");
  });

  // ---------------------------------------------------------------------------
  // A deal takes its event when it is made: POST /crm/from-enquiry
  // and POST /opportunities decide as the join's step 2 decides a deal, and the
  // edit (PATCH /opportunities/:id) gives a newly named enquiry the deal's event.

  describe("a deal takes its event when it is made", () => {
    const fromEnquiry = (v: SpineVenue, enquiryId: string): Promise<LightMyRequestResponse> =>
      post(v.admin, `/crm/from-enquiry/${enquiryId}`);
    const createDeal = (
      v: SpineVenue,
      body: { readonly title: string; readonly sourceEnquiryId?: string; readonly eventType?: string },
    ): Promise<LightMyRequestResponse> => post(v.admin, "/opportunities", { venueId: v.venueId, ...body });
    const patchDeal = (headers: { authorization: string }, dealId: string, body: Record<string, unknown>): Promise<LightMyRequestResponse> =>
      server.inject({ method: "PATCH", url: `/opportunities/${dealId}`, headers, payload: body });

    /** The venue's coordinator, as a platform admin (who may move a deal to any stage). */
    function platformAdmin(actor: SpineActor): { authorization: string } {
      return { authorization: `Bearer ${JSON.stringify({ ...actor, platformRole: "admin", email: `${actor.id}@event-spine.invalid` })}` };
    }

    /** The deal a create answered, which must be 201. */
    function made(response: LightMyRequestResponse): Deal {
      expect(response.statusCode, response.body).toBe(201);
      return MadeDealSchema.parse(response.json<unknown>()).data.opportunity;
    }

    async function dealRow(dealId: string): Promise<{ readonly event_id: string | null; readonly stage: string }> {
      const [row] = (await pool.query<{ event_id: string | null; stage: string }>(
        "SELECT event_id, stage FROM opportunities WHERE id = $1", [dealId])).rows;
      if (row === undefined) throw new Error("Missing deal");
      return row;
    }

    async function dealEvent(dealId: string): Promise<string | null> {
      return (await dealRow(dealId)).event_id;
    }

    async function dealsOf(enquiryId: string): Promise<number> {
      const [row] = (await pool.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM opportunities WHERE source_enquiry_id = $1", [enquiryId])).rows;
      return row?.count ?? 0;
    }

    function known(eventId: string | null): string {
      if (eventId === null) throw new Error("No event");
      return eventId;
    }

    /** The join of old records records nothing for these, and lists none of them. */
    async function joinLeavesAlone(records: readonly (readonly [string, "enquiry" | "opportunity"])[]): Promise<void> {
      for (const [id, kind] of records) {
        expect(await questionsOn(id, kind), `${kind} ${id}`).toEqual([]);
        expect(await joinsRecordedFor(id, kind), `${kind} ${id}`).toBe(0);
      }
    }

    // First, the writer decides as the join's step 2.

    it("a deal made from an enquiry whose bookings sit in two events is still made, with no event, and makes none; the join lists the enquiry and the deal waits", async () => {
      const v = await venue("deal, two events");
      const enquiryId = await enquiryInTwoEvents(v);
      const before = await eventCount(v.venueId);

      const deal = made(await fromEnquiry(v, enquiryId));
      expect(deal.eventId).toBeNull();
      expect(await dealEvent(deal.id)).toBeNull();
      expect(await enquiryEvent(enquiryId)).toBeNull();
      expect(await eventCount(v.venueId)).toBe(before);

      await joinOldRecords();
      expect(await questionsOn(enquiryId)).toEqual([{ reason: "reaches_many_events", resolved_at: null }]);
      await joinLeavesAlone([[deal.id, "opportunity"]]);
      expect(await dealEvent(deal.id)).toBeNull();
      expect(await enquiryEvent(enquiryId)).toBeNull();
      expect(await eventCount(v.venueId)).toBe(before);
    });

    it("a deal made from an enquiry whose one booking sits in an event takes that event with its enquiry, and makes none; the join changes nothing", async () => {
      const v = await venue("deal, one reached event");
      const enquiryId = await enquiry(v);
      const reached = await datelessEvent(v.venueId, "Where the dates are");
      await interestIn(v, enquiryId, reached, v.rooms.saloon);
      const before = await eventCount(v.venueId);

      const deal = made(await fromEnquiry(v, enquiryId));
      expect(deal.eventId).toBe(reached);
      expect(await enquiryEvent(enquiryId)).toBe(reached);
      expect(await eventCount(v.venueId)).toBe(before);

      await joinOldRecords();
      await joinLeavesAlone([[enquiryId, "enquiry"], [deal.id, "opportunity"]]);
      expect(await dealEvent(deal.id)).toBe(reached);
      expect(await enquiryEvent(enquiryId)).toBe(reached);
      expect(await eventCount(v.venueId)).toBe(before);
    });

    it("a deal made from a closed enquiry that reaches no event gets one event with its enquiry, as the join's step 2 makes it; the join changes nothing", async () => {
      const v = await venue("deal, closed enquiry");
      const rejected = await enquiry(v, { state: "rejected" });
      const withdrawn = await enquiry(v, { state: "withdrawn" });
      // Neither route refuses a closed enquiry: the press on it, and a deal that names it.
      const pressed = made(await fromEnquiry(v, rejected));
      const named = made(await createDeal(v, { title: "Second thoughts", sourceEnquiryId: withdrawn }));

      for (const [deal, enquiryId] of [[pressed, rejected], [named, withdrawn]] as const) {
        const eventId = known(deal.eventId);
        expect(await enquiryEvent(enquiryId)).toBe(eventId);
        // Made for the enquiry, so named as an enquiry's event is named.
        expect(await eventRow(eventId)).toMatchObject({
          name: "Fixture enquirer — Wedding", client_name: "Fixture enquirer", event_type: "wedding",
          status: "draft", starts_at: null, guest_count: 0, created_by: v.admin.id,
        });
        expect(await phaseCount(eventId)).toBe(DEFAULT_EVENT_PHASE_TEMPLATE.length);
      }
      expect(await eventCount(v.venueId)).toBe(2);

      await joinOldRecords();
      await joinLeavesAlone([[rejected, "enquiry"], [pressed.id, "opportunity"], [withdrawn, "enquiry"], [named.id, "opportunity"]]);
      expect(await enquiryEvent(rejected)).toBe(pressed.eventId);
      expect(await enquiryEvent(withdrawn)).toBe(named.eventId);
      expect(await eventCount(v.venueId)).toBe(2);
    });

    // What the enquiry's proposals with no event reach counts with its floor plan, as the join counts it.

    it("a deal made from an enquiry whose dates sit in one event, while a proposal of it with no event asks a deposit for another, is made with no event; the join lists the enquiry and the deal waits", async () => {
      const v = await venue("deal, dates and a deposit request");
      const enquiryId = await enquiry(v);
      await interestIn(v, enquiryId, await datelessEvent(v.venueId, "Where the dates are"), v.rooms.saloon);
      await proposalAskingDepositFor(v, enquiryId, await datelessEvent(v.venueId, "Where the deposit is asked for"));
      const before = await eventCount(v.venueId);

      const deal = made(await fromEnquiry(v, enquiryId));
      expect(deal.eventId).toBeNull();
      expect(await enquiryEvent(enquiryId)).toBeNull();
      expect(await eventCount(v.venueId)).toBe(before);

      await joinOldRecords();
      expect(await questionsOn(enquiryId)).toEqual([{ reason: "paths_disagree", resolved_at: null }]);
      await joinLeavesAlone([[deal.id, "opportunity"]]);
      expect(await dealEvent(deal.id)).toBeNull();
      expect(await enquiryEvent(enquiryId)).toBeNull();
    });

    it("a deal named on an enquiry whose floor plan is linked to one event, while a proposal of it with no event is sent on a plan linked to another, is made with no event; the join lists the enquiry", async () => {
      const v = await venue("deal, a plan and a proposal's plan");
      const enquiryId = await enquiry(v);
      await planLinkedTo(v, enquiryId, [await datelessEvent(v.venueId, "The enquiry's plan")]);
      await proposalIn(pool, v.venueId, "sent", { enquiryId, configurationId: await planOf(v, [await datelessEvent(v.venueId, "The proposal's plan")]) });
      const before = await eventCount(v.venueId);

      const deal = made(await createDeal(v, { title: "Two plans", sourceEnquiryId: enquiryId }));
      expect(deal.eventId).toBeNull();
      expect(await enquiryEvent(enquiryId)).toBeNull();
      expect(await eventCount(v.venueId)).toBe(before);

      await joinOldRecords();
      expect(await questionsOn(enquiryId)).toEqual([{ reason: "reaches_many_events", resolved_at: null }]);
      await joinLeavesAlone([[deal.id, "opportunity"]]);
      expect(await dealEvent(deal.id)).toBeNull();
    });

    it("a deal made from an enquiry whose one proposal with no event is sent on a plan linked to two events is made with no event; the join lists the enquiry", async () => {
      const v = await venue("deal, a proposal's wide plan");
      const enquiryId = await enquiry(v);
      const plan = await planOf(v, [await datelessEvent(v.venueId, "One room"), await datelessEvent(v.venueId, "Another room")]);
      await proposalIn(pool, v.venueId, "sent", { enquiryId, configurationId: plan });
      const before = await eventCount(v.venueId);

      const deal = made(await fromEnquiry(v, enquiryId));
      expect(deal.eventId).toBeNull();
      expect(await enquiryEvent(enquiryId)).toBeNull();
      expect(await eventCount(v.venueId)).toBe(before);

      await joinOldRecords();
      expect(await questionsOn(enquiryId)).toEqual([{ reason: "reaches_many_events", resolved_at: null }]);
      await joinLeavesAlone([[deal.id, "opportunity"]]);
      expect(await dealEvent(deal.id)).toBeNull();
    });

    it("a deal named on an enquiry whose one past proposal with no event is on a plan linked to one event takes that event with its enquiry, and makes none; the join changes nothing for them", async () => {
      const v = await venue("deal, a past proposal's plan");
      const enquiryId = await enquiry(v);
      const reached = await datelessEvent(v.venueId, "The past proposal's plan");
      await proposalIn(pool, v.venueId, "declined", { enquiryId, configurationId: await planOf(v, [reached]) });
      const before = await eventCount(v.venueId);

      const deal = made(await createDeal(v, { title: "Back again", sourceEnquiryId: enquiryId }));
      expect(deal.eventId).toBe(reached);
      expect(await enquiryEvent(enquiryId)).toBe(reached);
      expect(await eventCount(v.venueId)).toBe(before);

      await joinOldRecords();
      await joinLeavesAlone([[enquiryId, "enquiry"], [deal.id, "opportunity"]]);
      expect(await dealEvent(deal.id)).toBe(reached);
      expect(await enquiryEvent(enquiryId)).toBe(reached);
    });

    it("a deal that names a draft enquiry, or a request that books nothing, has an event of its own and the enquiry none, and the press on either is refused; the join changes nothing", async () => {
      const v = await venue("deal, draft and request");
      const draft = await enquiry(v, { state: "draft" });
      const request = await enquiry(v, { eventType: VENUE_ACCESS_ENQUIRY_TYPE });

      for (const [enquiryId, code] of [[draft, "ENQUIRY_NOT_SENT"], [request, "NOT_A_BOOKING_ENQUIRY"]] as const) {
        const refused = await fromEnquiry(v, enquiryId);
        expect(refused.statusCode, refused.body).toBe(422);
        expect(refused.json<unknown>()).toMatchObject({ code });
        expect(await dealsOf(enquiryId)).toBe(0);
      }
      expect(await eventCount(v.venueId)).toBe(0);

      const fromDraft = made(await createDeal(v, { title: "Wedding — Fixture enquirer", sourceEnquiryId: draft }));
      const fromRequest = made(await createDeal(v, { title: "Access visit", sourceEnquiryId: request }));
      // Named by the deal, its client the enquiry's and its occasion the deal's, else the enquiry's, as the join makes one.
      expect(await eventRow(fromDraft.eventId)).toMatchObject({ name: "Wedding — Fixture enquirer", client_name: "Fixture enquirer", event_type: "wedding" });
      expect(await eventRow(fromRequest.eventId)).toMatchObject({ name: "Access visit", client_name: "Fixture enquirer", event_type: VENUE_ACCESS_ENQUIRY_TYPE });
      expect(await enquiryEvent(draft)).toBeNull();
      expect(await enquiryEvent(request)).toBeNull();
      expect(await eventCount(v.venueId)).toBe(2);

      await joinOldRecords();
      await joinLeavesAlone([[draft, "enquiry"], [fromDraft.id, "opportunity"], [request, "enquiry"], [fromRequest.id, "opportunity"]]);
      expect(await enquiryEvent(draft)).toBeNull();
      expect(await enquiryEvent(request)).toBeNull();
      expect(await dealEvent(fromDraft.id)).toBe(fromDraft.eventId);
      expect(await dealEvent(fromRequest.id)).toBe(fromRequest.eventId);
      expect(await eventCount(v.venueId)).toBe(2);
    });

    it("a deal made from an enquiry whose link names a deleted event has an event of its own, as the join gives it; the enquiry's link stays", async () => {
      const v = await venue("deal, deleted link");
      const enquiryId = await enquiry(v);
      const gone = await datelessEvent(v.venueId, "Removed");
      await link(pool, "enquiries", enquiryId, gone);
      await pool.query("UPDATE events SET deleted_at = now() WHERE id = $1", [gone]);

      const deal = made(await createDeal(v, { title: "After the removal", sourceEnquiryId: enquiryId }));
      expect(deal.eventId).not.toBeNull();
      expect(deal.eventId).not.toBe(gone);
      expect(await eventRow(deal.eventId)).toMatchObject({ name: "After the removal", client_name: "Fixture enquirer", event_type: "wedding" });
      expect(await enquiryEvent(enquiryId)).toBe(gone);

      await joinOldRecords();
      await joinLeavesAlone([[enquiryId, "enquiry"], [deal.id, "opportunity"]]);
      expect(await enquiryEvent(enquiryId)).toBe(gone);
      expect(await dealEvent(deal.id)).toBe(deal.eventId);
    });

    it("a deal made from an enquiry reached only through its floor plan takes the plan's one event with its enquiry, and makes none; the join changes nothing", async () => {
      const v = await venue("deal, plan only");
      const enquiryId = await enquiry(v);
      const plansEvent = await datelessEvent(v.venueId, "The plan's event");
      await planLinkedTo(v, enquiryId, [plansEvent]);
      const before = await eventCount(v.venueId);

      const deal = made(await fromEnquiry(v, enquiryId));
      expect(deal.eventId).toBe(plansEvent);
      expect(await enquiryEvent(enquiryId)).toBe(plansEvent);
      expect(await eventCount(v.venueId)).toBe(before);

      await joinOldRecords();
      await joinLeavesAlone([[enquiryId, "enquiry"], [deal.id, "opportunity"]]);
      expect(await dealEvent(deal.id)).toBe(plansEvent);
      expect(await eventCount(v.venueId)).toBe(before);
    });

    it("a deal made from an enquiry on the join's list that reaches one event by then takes it with its enquiry; the join then closes the question as joined", async () => {
      const v = await venue("deal, listed enquiry");
      const enquiryId = await enquiry(v);
      const stays = await datelessEvent(v.venueId, "The event that stays");
      const leaves = await datelessEvent(v.venueId, "The event it leaves");
      await interestIn(v, enquiryId, stays, v.rooms.saloon);
      await interestIn(v, enquiryId, leaves, v.rooms.reception);
      await joinOldRecords();
      expect(await questionsOn(enquiryId)).toEqual([{ reason: "reaches_many_events", resolved_at: null }]);
      // Its booking in the second event is removed, so one event remains.
      await pool.query("UPDATE bookings SET deleted_at = now() WHERE enquiry_id = $1 AND event_id = $2", [enquiryId, leaves]);
      const events = await eventCount(v.venueId);

      // The join skips a deal whose enquiry is listed; the writer decides on today's data.
      const deal = made(await fromEnquiry(v, enquiryId));
      expect(deal.eventId).toBe(stays);
      expect(await enquiryEvent(enquiryId)).toBe(stays);
      expect(await eventCount(v.venueId)).toBe(events);

      // The next run closes the question as joined, to that event, by nobody, and changes nothing else.
      await joinOldRecords();
      const questions = (await pool.query<{ resolution: string | null; resolved_event_id: string | null; resolved_by: string | null; resolved: boolean }>(
        `SELECT resolution, resolved_event_id, resolved_by, resolved_at IS NOT NULL AS resolved
           FROM event_link_reviews WHERE subject_kind = 'enquiry' AND subject_id = $1`, [enquiryId])).rows;
      expect(questions).toEqual([{ resolution: "joined", resolved_event_id: stays, resolved_by: null, resolved: true }]);
      expect(await joinsRecordedFor(enquiryId)).toBe(0);
      await joinLeavesAlone([[deal.id, "opportunity"]]);
      expect(await dealEvent(deal.id)).toBe(stays);
      expect(await eventCount(v.venueId)).toBe(events);
    });

    it("an edit naming an enquiry on a deal with no event leaves the enquiry alone", async () => {
      const v = await venue("edit, deal with no event");
      // A deal made before deals took their event, still waiting for the join.
      const dealId = await dealIn(pool, v.venueId, "qualified");
      const enquiryId = await enquiry(v);

      const moved = await patchDeal(bearer(v.admin), dealId, { sourceEnquiryId: enquiryId });
      expect(moved.statusCode, moved.body).toBe(200);
      expect(await dealRow(dealId)).toEqual({ event_id: null, stage: "qualified" });
      expect(await enquiryEvent(enquiryId)).toBeNull();
      expect(await eventCount(v.venueId)).toBe(0);
    });

    // The brief's cases.

    it("a deal made from an enquiry takes the enquiry's event; from an enquiry with none, one event for both", async () => {
      const v = await venue("deal, the enquiry's event");
      const openedEnquiry = await enquiry(v);
      const itsEvent = opened(await openAsEvent(v.admin, openedEnquiry)).eventId;
      const fresh = await enquiry(v);

      const onOpened = made(await fromEnquiry(v, openedEnquiry));
      expect(onOpened.eventId).toBe(itsEvent);
      expect(await enquiryEvent(openedEnquiry)).toBe(itsEvent);
      const onFresh = made(await fromEnquiry(v, fresh));
      expect(onFresh.eventId).not.toBeNull();
      expect(onFresh.eventId).not.toBe(itsEvent);
      expect(await enquiryEvent(fresh)).toBe(onFresh.eventId);
      expect(await eventCount(v.venueId)).toBe(2);
      const counts = await readSpineInvariant(spine.db, v.venueId);
      expect(spineInvariantHolds(counts), JSON.stringify(counts)).toBe(true);
    });

    it("a deal with no enquiry gets an event of its own, named by the deal", async () => {
      const v = await venue("deal, no enquiry");
      const deal = made(await createDeal(v, { title: "Burns supper for the Gillies", eventType: "Burns supper" }));
      const eventId = known(deal.eventId);
      expect(await eventRow(eventId)).toMatchObject({
        name: "Burns supper for the Gillies", client_name: null, event_type: "Burns supper",
        status: "draft", starts_at: null, guest_count: 0, created_by: v.admin.id,
      });
      // An occasion the venue does not name: the arrival and the breakdown alone.
      expect(await phaseCount(eventId)).toBe(2);
      expect(await eventCount(v.venueId)).toBe(1);

      await joinOldRecords();
      await joinLeavesAlone([[deal.id, "opportunity"]]);
      expect(await eventCount(v.venueId)).toBe(1);
    });

    it("a second open deal on the same event is refused, names the first, and writes nothing", async () => {
      const v = await venue("second open deal");
      const enquiryId = await enquiry(v);
      const first = made(await fromEnquiry(v, enquiryId));
      const again = await createDeal(v, { title: "Second", sourceEnquiryId: enquiryId });
      expect(again.statusCode, again.body).toBe(409);
      expect(again.json<unknown>()).toEqual({ error: OPEN_DEAL_REFUSAL, code: "EVENT_HAS_OPEN_DEAL", dealId: first.id });
      expect(await dealsOf(enquiryId)).toBe(1);
      expect(await eventCount(v.venueId)).toBe(1);
    });

    // An older open deal of the enquiry with no event takes the enquiry's event first, as the join takes deals oldest
    // first and lists a newer one beside it as a second open deal: a new deal is refused naming the older one.

    /** An open deal of the enquiry with no event, made an hour before the case's other rows (at another venue when given one). */
    async function olderDealWaiting(
      enquiryId: string, venueId: string, facts: { readonly stage?: "qualified" | "lost"; readonly deleted?: boolean } = {},
    ): Promise<string> {
      const stage = facts.stage ?? "qualified";
      const [row] = (await pool.query<{ id: string }>(`INSERT INTO opportunities (venue_id, title, stage, source_enquiry_id, closed_at,
          deleted_at, created_at)
        VALUES ($1, 'The older deal', $2, $3, CASE WHEN $4 THEN now() END, CASE WHEN $5 THEN now() END, now() - interval '1 hour')
        RETURNING id`, [venueId, stage, enquiryId, stage === "lost", facts.deleted ?? false])).rows;
      if (row === undefined) throw new Error("Deal fixture missing");
      return row.id;
    }

    /** What a refused deal must leave as it found: the venue's deals and events, the enquiry's link and the older deal's. */
    async function leftAsFound(venueId: string, enquiryId: string, older: string): Promise<Record<string, unknown>> {
      return (await pool.query<Record<string, unknown>>(
        `SELECT (SELECT count(*)::int FROM opportunities WHERE venue_id = $1) AS deals,
                (SELECT count(*)::int FROM events WHERE venue_id = $1) AS events,
                (SELECT event_id FROM enquiries WHERE id = $2) AS enquiry_event,
                (SELECT event_id FROM opportunities WHERE id = $3) AS older_deal_event`, [venueId, enquiryId, older])).rows[0] ?? {};
    }

    function refusedNaming(response: LightMyRequestResponse, dealId: string): void {
      expect(response.statusCode, response.body).toBe(409);
      expect(response.json<unknown>()).toEqual({ error: OPEN_DEAL_REFUSAL, code: "EVENT_HAS_OPEN_DEAL", dealId });
    }

    it("a deal named on an enquiry linked to an event, while an older open deal of it has no event, is refused naming the older deal and writes nothing; the join gives the older deal that event", async () => {
      const v = await venue("older deal, linked enquiry");
      const enquiryId = await enquiry(v);
      const itsEvent = await datelessEvent(v.venueId, "The enquiry's event");
      await link(pool, "enquiries", enquiryId, itsEvent);
      const older = await olderDealWaiting(enquiryId, v.venueId);
      const before = await leftAsFound(v.venueId, enquiryId, older);

      refusedNaming(await createDeal(v, { title: "A newer deal", sourceEnquiryId: enquiryId }), older);
      expect(await leftAsFound(v.venueId, enquiryId, older)).toEqual(before);

      await joinOldRecords();
      expect(await dealEvent(older)).toBe(itsEvent);
      expect(await enquiryEvent(enquiryId)).toBe(itsEvent);
    });

    it("a deal named on an enquiry whose one booking sits in an event, while an older open deal of it has no event, is refused naming the older deal and writes nothing; the join gives both that event", async () => {
      const v = await venue("older deal, one reached event");
      const enquiryId = await enquiry(v);
      const reached = await datelessEvent(v.venueId, "Where the dates are");
      await interestIn(v, enquiryId, reached, v.rooms.saloon);
      const older = await olderDealWaiting(enquiryId, v.venueId);
      const before = await leftAsFound(v.venueId, enquiryId, older);

      refusedNaming(await createDeal(v, { title: "A newer deal", sourceEnquiryId: enquiryId }), older);
      expect(await leftAsFound(v.venueId, enquiryId, older)).toEqual(before);

      await joinOldRecords();
      expect(await enquiryEvent(enquiryId)).toBe(reached);
      expect(await dealEvent(older)).toBe(reached);
    });

    it("a deal named on an open enquiry that reaches no event, while an older open deal of it has no event, is refused naming the older deal and makes no event; the join makes one for the enquiry and the older deal", async () => {
      const v = await venue("older deal, nothing reached");
      const enquiryId = await enquiry(v);
      const older = await olderDealWaiting(enquiryId, v.venueId);
      const before = await leftAsFound(v.venueId, enquiryId, older);
      expect(before["events"]).toBe(0);

      refusedNaming(await createDeal(v, { title: "A newer deal", sourceEnquiryId: enquiryId }), older);
      expect(await leftAsFound(v.venueId, enquiryId, older)).toEqual(before);

      await joinOldRecords();
      const madeForBoth = known(await enquiryEvent(enquiryId));
      expect(await dealEvent(older)).toBe(madeForBoth);
      expect(await eventCount(v.venueId)).toBe(1);
    });

    it("a deal named on a closed enquiry that reaches no event, while an older open deal of it with no event has a proposal asking a deposit for another event, is refused naming the older deal and makes no event; the join gives both that event", async () => {
      const v = await venue("older deal, its proposal's event");
      const enquiryId = await enquiry(v, { state: "withdrawn" });
      const older = await olderDealWaiting(enquiryId, v.venueId);
      const asked = await datelessEvent(v.venueId, "Where the older deal's deposit is asked for");
      const proposalId = await proposalIn(pool, v.venueId, "sent", { opportunityId: older });
      await pool.query(`INSERT INTO proposal_deposit_requests (venue_id, proposal_id, event_id, proposal_version, proposal_version_hash, basis,
          quote_total_minor, amount_minor, currency)
        VALUES ($1, $2, $3, 1, $4, 'amount', 100000, 25000, 'GBP')`, [v.venueId, proposalId, asked, "a".repeat(64)]);
      const before = await leftAsFound(v.venueId, enquiryId, older);

      refusedNaming(await createDeal(v, { title: "A newer deal", sourceEnquiryId: enquiryId }), older);
      expect(await leftAsFound(v.venueId, enquiryId, older)).toEqual(before);

      await joinOldRecords();
      expect(await dealEvent(older)).toBe(asked);
      expect(await enquiryEvent(enquiryId)).toBe(asked);
      expect(await eventCount(v.venueId)).toBe(1);
    });

    it("an older deal of the enquiry stands in a new deal's way only while it is open, undeleted, of the venue, with no event and no open question of its own", async () => {
      const v = await venue("older deals that wait for nothing");
      const elsewhere = await venue("older deals, another venue");
      const enquiryId = await enquiry(v);
      const listed = await olderDealWaiting(enquiryId, v.venueId);
      await insertReview(pool, { venue_id: v.venueId, subject_kind: "opportunity", subject_id: listed, reason: "second_open_deal", detail: "Fixture question." });
      await olderDealWaiting(enquiryId, v.venueId, { stage: "lost" });
      await olderDealWaiting(enquiryId, v.venueId, { deleted: true });
      await olderDealWaiting(enquiryId, elsewhere.venueId);
      // One with an event, though that event was deleted (so nothing of the enquiry's reaches it).
      const removed = await datelessEvent(v.venueId, "A removed event");
      await link(pool, "opportunities", await olderDealWaiting(enquiryId, v.venueId), removed);
      await pool.query("UPDATE events SET deleted_at = now() WHERE id = $1", [removed]);

      // The join skips the listed deal, leaves the lost and the deleted one and the one with an event, and never
      // reads this enquiry for another venue's deal: so the new deal takes the event, made for the enquiry and the
      // deal together.
      const deal = made(await createDeal(v, { title: "A newer deal", sourceEnquiryId: enquiryId }));
      const eventId = known(deal.eventId);
      expect(await enquiryEvent(enquiryId)).toBe(eventId);
      expect(await dealEvent(listed)).toBeNull();
      expect(await eventCount(v.venueId)).toBe(2);
    });

    it("an older deal whose own question was resolved waits for the event again, and of two older deals waiting the oldest is named", async () => {
      const v = await venue("older deals, a resolved question and two waiting");
      const enquiryId = await enquiry(v);
      // The oldest: its question of its own (as the join lists a second open deal) was resolved since.
      const oldest = await olderDealWaiting(enquiryId, v.venueId);
      await pool.query("UPDATE opportunities SET created_at = now() - interval '2 hours' WHERE id = $1", [oldest]);
      const question = await insertReview(pool, { venue_id: v.venueId, subject_kind: "opportunity", subject_id: oldest, reason: "second_open_deal", detail: "Fixture question." });
      await pool.query("UPDATE event_link_reviews SET resolved_at = now(), resolution = 'kept_apart' WHERE id = $1", [question]);
      // A newer one, also waiting.
      const newer = await olderDealWaiting(enquiryId, v.venueId);
      const before = await leftAsFound(v.venueId, enquiryId, oldest);

      refusedNaming(await createDeal(v, { title: "A newest deal", sourceEnquiryId: enquiryId }), oldest);
      expect(await leftAsFound(v.venueId, enquiryId, oldest)).toEqual(before);

      // The join, which takes deals oldest first and reads a resolved question as closed, gives the oldest the event.
      await joinOldRecords();
      const madeForBoth = known(await enquiryEvent(enquiryId));
      expect(await dealEvent(oldest)).toBe(madeForBoth);
      expect(await dealEvent(newer)).toBeNull();
    });

    it("Create opportunity on an enquiry whose booking sits in an event with another enquiry's open deal is refused naming it, and keeps nothing it wrote", async () => {
      const v = await venue("crm press refused");
      const shared = await datelessEvent(v.venueId, "The shared event");
      const theirs = await enquiry(v);
      await link(pool, "enquiries", theirs, shared);
      const openDeal = await dealIn(pool, v.venueId, "qualified", theirs);
      await link(pool, "opportunities", openDeal, shared);
      const pressed = await enquiry(v);
      await interestIn(v, pressed, shared, v.rooms.saloon);
      /** What the press writes before it reaches the deal's event (a person with their email point, a household and its membership), and after. */
      const written = async (): Promise<Record<string, number>> => (await pool.query<Record<string, number>>(
        `SELECT (SELECT count(*)::int FROM contacts WHERE venue_id = $1) AS people,
                (SELECT count(*)::int FROM contact_points WHERE venue_id = $1) AS points,
                (SELECT count(*)::int FROM client_accounts WHERE venue_id = $1) AS organisations,
                (SELECT count(*)::int FROM account_memberships WHERE venue_id = $1) AS memberships,
                (SELECT count(*)::int FROM opportunities WHERE venue_id = $1) AS deals,
                (SELECT count(*)::int FROM events WHERE venue_id = $1) AS events`, [v.venueId])).rows[0] ?? {};
      const before = await written();

      const refused = await fromEnquiry(v, pressed);
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json<unknown>()).toEqual({ error: OPEN_DEAL_REFUSAL, code: "EVENT_HAS_OPEN_DEAL", dealId: openDeal });
      // The whole press rolled back: no deal, event, link, person or household of its own is left.
      expect(await written()).toEqual(before);
      const [left] = (await pool.query<{ event_id: string | null; contact_id: string | null }>(
        "SELECT event_id, contact_id FROM enquiries WHERE id = $1", [pressed])).rows;
      expect(left).toEqual({ event_id: null, contact_id: null });
      expect(await dealsOf(pressed)).toBe(0);
    });

    it("a lost deal does not stand in the way of a new one, on the same event; a platform admin reopening the lost one beside it is refused plainly", async () => {
      const v = await venue("lost, then a new deal");
      const enquiryId = await enquiry(v);
      const lost = made(await fromEnquiry(v, enquiryId));
      const closed = await patchDeal(bearer(v.admin), lost.id, { stage: "lost", note: "Chose another date" });
      expect(closed.statusCode, closed.body).toBe(200);

      const next = made(await createDeal(v, { title: "Second try", sourceEnquiryId: enquiryId }));
      expect(next.eventId).toBe(lost.eventId);
      expect(await eventCount(v.venueId)).toBe(1);

      // A platform admin may move a deal to any stage, but not open a second deal on an event.
      const reopened = await patchDeal(platformAdmin(v.admin), lost.id, { stage: "new" });
      expect(reopened.statusCode, reopened.body).toBe(409);
      expect(reopened.json<unknown>()).toEqual({ error: REOPEN_REFUSAL, code: "EVENT_HAS_OPEN_DEAL", dealId: next.id });
      expect(await dealRow(lost.id)).toEqual({ event_id: lost.eventId, stage: "lost" });
    });

    it("changing a deal's enquiry leaves its event where it was; the new enquiry takes it when it had none, keeps its own when it had one, and the count holds", async () => {
      const v = await venue("deal changes enquiry");
      const asCoordinator = bearer(v.admin);

      // An enquiry with no event takes the deal's.
      const deal = made(await createDeal(v, { title: "Ceilidh" }));
      const bare = await enquiry(v);
      const moved = await patchDeal(asCoordinator, deal.id, { sourceEnquiryId: bare });
      expect(moved.statusCode, moved.body).toBe(200);
      expect(await dealEvent(deal.id)).toBe(deal.eventId);
      expect(await enquiryEvent(bare)).toBe(deal.eventId);

      // One that already has its event keeps it; the deal keeps its own.
      const other = made(await createDeal(v, { title: "Dinner" }));
      const owned = await enquiry(v);
      const ownEvent = opened(await openAsEvent(v.admin, owned)).eventId;
      const named = await patchDeal(asCoordinator, other.id, { sourceEnquiryId: owned });
      expect(named.statusCode, named.body).toBe(200);
      expect(await dealEvent(other.id)).toBe(other.eventId);
      expect(await enquiryEvent(owned)).toBe(ownEvent);

      // A draft never takes one.
      const third = made(await createDeal(v, { title: "Supper" }));
      const draft = await enquiry(v, { state: "draft" });
      expect((await patchDeal(asCoordinator, third.id, { sourceEnquiryId: draft })).statusCode).toBe(200);
      expect(await enquiryEvent(draft)).toBeNull();
      expect(await dealEvent(third.id)).toBe(third.eventId);

      const counts = await readSpineInvariant(spine.db, v.venueId);
      expect(spineInvariantHolds(counts), JSON.stringify(counts)).toBe(true);
      await joinOldRecords();
      await joinLeavesAlone([[bare, "enquiry"], [owned, "enquiry"], [draft, "enquiry"],
        [deal.id, "opportunity"], [other.id, "opportunity"], [third.id, "opportunity"]]);
    });

    it("changing a deal's enquiry to one whose own records reach another event leaves that enquiry's link empty for the join's list", async () => {
      const v = await venue("deal names a reached enquiry");
      const deal = made(await createDeal(v, { title: "Ceilidh" }));
      const elsewhere = await enquiry(v);
      await interestIn(v, elsewhere, await datelessEvent(v.venueId, "Where its dates are"), v.rooms.saloon);

      const moved = await patchDeal(bearer(v.admin), deal.id, { sourceEnquiryId: elsewhere });
      expect(moved.statusCode, moved.body).toBe(200);
      expect(await dealEvent(deal.id)).toBe(deal.eventId);
      expect(await enquiryEvent(elsewhere)).toBeNull();

      await joinOldRecords();
      expect(await questionsOn(elsewhere)).toEqual([{ reason: "reaches_many_events", resolved_at: null }]);
      expect(await enquiryEvent(elsewhere)).toBeNull();
      expect(await dealEvent(deal.id)).toBe(deal.eventId);
    });

    it("an edit naming an enquiry takes the enquiry before it writes the deal", async () => {
      const v = await venue("edit lock order");
      const deal = made(await createDeal(v, { title: "Ceilidh" }));
      const enquiryId = await enquiry(v);
      let moving: Promise<LightMyRequestResponse> | undefined;
      let waiting: readonly { readonly query: string }[] = [];
      try {
        await withLockedEnquiry(enquiryId, "NO KEY UPDATE", async (client) => {
          moving = patchDeal(bearer(v.admin), deal.id, { sourceEnquiryId: enquiryId });
          await blocked(1);
          waiting = (await pool.query<{ query: string }>(
            "SELECT query FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [APPLICATION_NAME])).rows;
          // The deal row is not held while the edit waits for the enquiry.
          await client.query("SELECT id FROM opportunities WHERE id = $1 FOR UPDATE NOWAIT", [deal.id]);
          await client.query("COMMIT");
        });
      } finally {
        // Every request started is settled before the case ends, on every path.
        await Promise.allSettled([moving]);
      }
      expect(waiting).toHaveLength(1);
      expect(waiting[0]?.query).toMatch(/from "enquiries" .* for no key update/u);
      const response = await moving;
      expect(response?.statusCode, response?.body).toBe(200);
      expect(await enquiryEvent(enquiryId)).toBe(deal.eventId);
    }, 30_000);

    it("two deals pressed at once for one enquiry: one is made, the other is refused naming it, never a 500", async () => {
      const v = await venue("two deals at once");
      const enquiryId = await enquiry(v);
      let first: Promise<LightMyRequestResponse> | undefined;
      let second: Promise<LightMyRequestResponse> | undefined;
      try {
        // Both wait on the enquiry, the first ahead of the second, then run in that order.
        await withLockedEnquiry(enquiryId, "NO KEY UPDATE", async (client) => {
          first = createDeal(v, { title: "First press", sourceEnquiryId: enquiryId });
          await blocked(1);
          second = createDeal(v, { title: "Second press", sourceEnquiryId: enquiryId });
          await blocked(2);
          await client.query("COMMIT");
        });
      } finally {
        await Promise.allSettled([first, second]);
      }
      if (first === undefined || second === undefined) throw new Error("A press never started");
      const winner = made(await first);
      const refused = await second;
      expect(refused.statusCode, refused.body).toBe(409);
      expect(refused.json<unknown>()).toEqual({ error: OPEN_DEAL_REFUSAL, code: "EVENT_HAS_OPEN_DEAL", dealId: winner.id });
      expect(await dealsOf(enquiryId)).toBe(1);
      expect(await enquiryEvent(enquiryId)).toBe(winner.eventId);
      expect(await eventCount(v.venueId)).toBe(1);

      // At the same moment, five rounds: one made, the other refused naming it, never a 500.
      for (let round = 0; round < 5; round += 1) {
        const pressedOn = await enquiry(v);
        const answers = await Promise.all([
          createDeal(v, { title: "One press", sourceEnquiryId: pressedOn }),
          createDeal(v, { title: "The other press", sourceEnquiryId: pressedOn }),
        ]);
        expect(answers.map((answer) => answer.statusCode).sort(), answers.map((answer) => answer.body).join("\n")).toEqual([201, 409]);
        const [kept] = answers.filter((answer) => answer.statusCode === 201).map(made);
        const [turnedAway] = answers.filter((answer) => answer.statusCode === 409);
        expect(turnedAway?.json<unknown>()).toEqual({ error: OPEN_DEAL_REFUSAL, code: "EVENT_HAS_OPEN_DEAL", dealId: kept?.id });
        expect(await dealsOf(pressedOn)).toBe(1);
      }
    }, 60_000);

    it("a deal whose event is given an open deal by another writer while it is made is refused naming that deal, never a 500", async () => {
      const v = await venue("open deal at the same moment");
      const enquiryId = await enquiry(v);
      const eventId = opened(await openAsEvent(v.admin, enquiryId)).eventId;
      const writer = await pool.connect();
      let pressed: Promise<LightMyRequestResponse> | undefined;
      let theirs: string | undefined;
      let waiting: readonly { readonly query: string }[] = [];
      try {
        await writer.query("BEGIN");
        theirs = (await writer.query<{ id: string }>(
          "INSERT INTO opportunities (venue_id, title, stage, event_id) VALUES ($1, 'Another writer''s deal', 'new', $2) RETURNING id",
          [v.venueId, eventId])).rows[0]?.id;
        pressed = createDeal(v, { title: "This press", sourceEnquiryId: enquiryId });
        // It sees no open deal on the event, and waits at its insert on the one-open-deal index.
        await blocked(1);
        waiting = (await pool.query<{ query: string }>(
          "SELECT query FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [APPLICATION_NAME])).rows;
        await writer.query("COMMIT");
      } catch (error) {
        await writer.query("ROLLBACK");
        await pressed?.catch(() => undefined);
        throw error;
      } finally {
        writer.release();
      }
      const response = await pressed;
      expect(theirs).toEqual(expect.any(String));
      expect(waiting).toHaveLength(1);
      expect(waiting[0]?.query).toMatch(/^insert into "opportunities"/iu);
      expect(response?.statusCode, response?.body).toBe(409);
      expect(response?.json<unknown>()).toEqual({ error: OPEN_DEAL_REFUSAL, code: "EVENT_HAS_OPEN_DEAL", dealId: theirs });
      expect(await dealsOf(enquiryId)).toBe(0);
    }, 30_000);

    // What a live writer made an event for, recorded in the INSERT that makes it.

    async function madeForOf(eventId: string): Promise<{ readonly made_for_kind: string | null; readonly made_for_id: string | null }> {
      const [row] = (await pool.query<{ made_for_kind: string | null; made_for_id: string | null }>(
        "SELECT made_for_kind, made_for_id FROM events WHERE id = $1", [eventId])).rows;
      if (row === undefined) throw new Error("Missing event");
      return row;
    }

    it("an event a live writer makes records what it was made for: an enquiry opened as an event, an enquiry a deal is made from, a deal's own event", async () => {
      const v = await venue("made for, the writers");
      const openedEnquiry = await enquiry(v);
      const itsEvent = opened(await openAsEvent(v.admin, openedEnquiry)).eventId;
      // One event made for a fresh enquiry and its new deal together: made for the enquiry it is named from.
      const fresh = await enquiry(v);
      const withEnquiry = made(await fromEnquiry(v, fresh));
      // A deal with no enquiry, and one from a draft enquiry: each an event of its own, named by the deal.
      const alone = made(await createDeal(v, { title: "Burns supper" }));
      const draft = await enquiry(v, { state: "draft" });
      const fromDraft = made(await createDeal(v, { title: "Draft supper", sourceEnquiryId: draft }));

      expect(await madeForOf(itsEvent)).toEqual({ made_for_kind: "enquiry", made_for_id: openedEnquiry });
      expect(await madeForOf(known(withEnquiry.eventId))).toEqual({ made_for_kind: "enquiry", made_for_id: fresh });
      expect(await madeForOf(known(alone.eventId))).toEqual({ made_for_kind: "opportunity", made_for_id: alone.id });
      expect(await madeForOf(known(fromDraft.eventId))).toEqual({ made_for_kind: "opportunity", made_for_id: fromDraft.id });
    });

    it("an event the bind makes for a hold from an enquiry records the enquiry, whether or not the enquiry takes it", async () => {
      const v = await venue("made for, the bind");
      const takes = await enquiry(v);
      // A request that books nothing: its hold has an event the enquiry does not take.
      const leaves = await enquiry(v, { eventType: VENUE_ACCESS_ENQUIRY_TYPE });
      const taken = known((await holdFromEnquiry(v, takes)).eventId);
      const left = known((await holdFromEnquiry(v, leaves, 1)).eventId);
      expect([await enquiryEvent(takes), await enquiryEvent(leaves)]).toEqual([taken, null]);
      expect(await madeForOf(taken)).toEqual({ made_for_kind: "enquiry", made_for_id: takes });
      expect(await madeForOf(left)).toEqual({ made_for_kind: "enquiry", made_for_id: leaves });
    });

    it("an event the bind makes for a hold of no enquiry, one staff make, and one the join makes record nothing", async () => {
      const v = await venue("made for nothing");
      const staffs = await post(v.admin, "/events", { venueId: v.venueId, name: "TEST ONLY staff event" });
      expect(staffs.statusCode, staffs.body).toBe(201);
      const [staffEvent] = (await pool.query<{ id: string }>("SELECT id FROM events WHERE venue_id = $1 AND name = 'TEST ONLY staff event'",
        [v.venueId])).rows;
      const worked = await enquiry(v);
      await pool.query("UPDATE enquiries SET first_response_at = now(), first_response_channel = 'email', first_response_recorded_at = now() WHERE id = $1", [worked]);
      await joinOldRecords();
      const joinsEvent = known(await enquiryEvent(worked));
      expect(await joinsRecordedFor(worked)).toBe(1);

      // A hold of no enquiry: the bind makes it an event of its own.
      const alone = await post(v.admin, "/bookings", {
        venueId: v.venueId, spaceId: v.rooms.hall, kind: "hold", title: "TEST ONLY a held date",
        startsAt: at("18:00", 3), endsAt: at("23:00", 3), ...hygiene(v.admin.id),
      });
      expect(alone.statusCode, alone.body).toBe(201);
      const aloneEvent = BookingSchema.parse(alone.json<{ data: unknown }>().data).eventId;
      if (aloneEvent === null) throw new Error("The hold of no enquiry has no event");

      for (const eventId of [staffEvent?.id ?? "", joinsEvent, aloneEvent]) {
        expect(await madeForOf(eventId), eventId).toEqual({ made_for_kind: null, made_for_id: null });
      }
    });
  });
});
