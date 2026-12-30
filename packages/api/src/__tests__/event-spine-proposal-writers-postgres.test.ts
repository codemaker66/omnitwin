import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool, type PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { DEFAULT_EVENT_PHASE_TEMPLATE, defaultEventPhaseInputs, PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION } from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { bookingRoutes } from "../routes/bookings.js";
import { crmRoutes } from "../routes/crm.js";
import { enquiryRoutes } from "../routes/enquiries.js";
import { opportunityRoutes } from "../routes/opportunities.js";
import { proposalRoutes } from "../routes/proposals.js";
import { readSpineInvariant, spineInvariantHolds } from "../services/event-spine-invariant.js";
import {
  deal as dealIn,
  enquiry as enquiryIn,
  event as eventIn,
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
// A proposal's event through the routes (the spine, part two): it takes one
// as it is made for a deal or an enquiry, or, made from a plan alone, as it is
// sent; an edit of its deal or enquiry moves it, never empties it, and is
// refused once something was agreed; and its changes are announced on it.
// What the writer decides, against the join of old records, on every
// combination of records: event-spine-proposal-parity-postgres.test.ts.
//
// The second half is acts at the same moment, on one enquiry: whatever their
// order, they end on one event, and no request answers a 500 (serverErrors).
//
// The suite runs on a throwaway database of its own (openSpineDatabase); the
// shared platform database is only the door to the cluster.
// ---------------------------------------------------------------------------

const target = platformTarget();
const LABEL = "proposal_writers";
const APPLICATION_NAME = `spine_${LABEL}`;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Saturday 9 August 2031, midnight UTC: far from any other fixture's dates. */
const SATURDAY = Date.parse("2031-08-09T00:00:00.000Z");
const ROUNDS = 10;

const VERSION_PAYLOAD = {
  schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, title: "Burns Supper", clientMessage: null, configurationId: null,
  layoutRevision: null, capacityNote: null, packageSummary: [], quote: null,
};

const PROPOSAL_EVENT_FIXED = {
  error: "This proposal has an agreement, a deposit request or a payment on record, so it stays with its event.",
  code: "PROPOSAL_EVENT_FIXED",
};

const ProposalSchema = z.object({
  id: z.uuid(), eventId: z.uuid().nullable(), status: z.string(), title: z.string(),
  opportunityId: z.uuid().nullable(), enquiryId: z.uuid().nullable(),
});
type Proposal = z.infer<typeof ProposalSchema>;

/** An instant so many days from the test Saturday (UTC). */
function at(hour: number, day = 0): string {
  return new Date(SATURDAY + day * DAY + hour * HOUR).toISOString();
}

type Headers = { readonly authorization: string };

function bearer(actor: SpineActor): Headers {
  return { authorization: `Bearer ${JSON.stringify({ ...actor, email: `${actor.id}@event-spine.invalid` })}` };
}

/** The venue's coordinator, as a platform admin (who may move a proposal to any status and edit it in any). */
function platformAdmin(actor: SpineActor): Headers {
  return { authorization: `Bearer ${JSON.stringify({ ...actor, platformRole: "admin", email: `${actor.id}@event-spine.invalid` })}` };
}

describe.skipIf(target === undefined)("a proposal takes its event when it is made or sent, and keeps it", () => {
  let spine: SpineDatabase;
  let pool: Pool;
  let server: FastifyInstance;
  /** Every answer of 500 or above, by any request of the case. */
  const serverErrors: string[] = [];

  beforeAll(async () => {
    spine = await openSpineDatabase(LABEL);
    pool = spine.pool;
    server = Fastify();
    server.addHook("onSend", async (request, reply, payload) => {
      if (reply.statusCode >= 500) serverErrors.push(`${request.method} ${request.url}: ${String(reply.statusCode)} ${String(payload)}`);
      return payload;
    });
    await server.register(enquiryRoutes, { db: spine.db, prefix: "/enquiries" });
    await server.register(bookingRoutes, { db: spine.db, prefix: "/bookings" });
    await server.register(crmRoutes, { db: spine.db, prefix: "/crm" });
    await server.register(opportunityRoutes, { db: spine.db, prefix: "/opportunities" });
    await server.register(proposalRoutes, { db: spine.db, prefix: "/proposals" });
    await server.ready();
  }, 180_000);
  // Closing the pool and dropping the migrated throwaway database can pass the 10 s default hook budget.
  afterAll(async () => { await server?.close(); await spine?.close(); }, 120_000);
  // A deadlock or a missed conflict answers a 500: none may, in any case.
  afterEach(() => { expect(serverErrors.splice(0)).toEqual([]); });

  const venue = (label: string): Promise<SpineVenue> => venueIn(pool, label);

  function call(method: "POST" | "PATCH", headers: Headers, url: string, payload?: Record<string, unknown>): Promise<LightMyRequestResponse> {
    return server.inject({ method, url, headers: { ...headers }, ...(payload === undefined ? {} : { payload }) });
  }
  const createRaw = (v: SpineVenue, body: Record<string, unknown>): Promise<LightMyRequestResponse> =>
    call("POST", bearer(v.admin), "/proposals", { venueId: v.venueId, title: "Burns Supper", ...body });
  const patchRaw = (headers: Headers, id: string, body: Record<string, unknown>): Promise<LightMyRequestResponse> =>
    call("PATCH", headers, `/proposals/${id}`, body);
  const move = (headers: Headers, id: string, status: string): Promise<LightMyRequestResponse> =>
    call("POST", headers, `/proposals/${id}/transition`, { status });
  const shareLink = (v: SpineVenue, id: string): Promise<LightMyRequestResponse> =>
    call("POST", bearer(v.admin), `/proposals/${id}/share-token`, {});
  const reportReply = (v: SpineVenue, enquiryId: string): Promise<LightMyRequestResponse> =>
    call("POST", bearer(v.admin), `/enquiries/${enquiryId}/first-response`, { channel: "email" });
  const dealFromEnquiry = (v: SpineVenue, enquiryId: string): Promise<LightMyRequestResponse> =>
    call("POST", bearer(v.admin), `/crm/from-enquiry/${enquiryId}`);
  const createDeal = (v: SpineVenue, body: Record<string, unknown>): Promise<LightMyRequestResponse> =>
    call("POST", bearer(v.admin), "/opportunities", { venueId: v.venueId, title: "Other route", ...body });
  const holdFromEnquiry = (v: SpineVenue, enquiryId: string, day = 0): Promise<LightMyRequestResponse> =>
    call("POST", bearer(v.admin), "/bookings/from-enquiry", {
      enquiryId, spaceId: v.rooms.hall, startsAt: at(18, day), endsAt: at(23, day), decisionAt: at(10, day - 45),
      ownerUserId: v.admin.id, nextAction: "Call the couple about the date.", nextActionDueAt: at(10, day - 52),
    });

  function answered(response: LightMyRequestResponse, status: number): Proposal {
    expect(response.statusCode, response.body).toBe(status);
    return ProposalSchema.parse(response.json<{ data: unknown }>().data);
  }

  /** A new proposal, whose answer names the event it is stored with. */
  async function create(v: SpineVenue, body: Record<string, unknown> = {}): Promise<Proposal> {
    const made = answered(await createRaw(v, body), 201);
    expect(made.eventId).toBe(await eventOf("proposals", made.id));
    return made;
  }

  /** The proposal with a first version, so that it can be sent. */
  async function withVersion(proposalId: string): Promise<string> {
    await pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 1, $2, $3)",
      [proposalId, JSON.stringify(VERSION_PAYLOAD), "a".repeat(64)]);
    await pool.query("UPDATE proposals SET current_version = 1 WHERE id = $1", [proposalId]);
    return proposalId;
  }

  async function eventOf(table: "proposals" | "enquiries" | "opportunities" | "proposal_deposit_requests" | "bookings", id: string): Promise<string | null> {
    const [row] = (await pool.query<{ event_id: string | null }>(`SELECT event_id FROM ${table} WHERE id = $1`, [id])).rows;
    if (row === undefined) throw new Error(`No ${table} row ${id}`);
    return row.event_id;
  }

  function known(eventId: string | null): string {
    if (eventId === null) throw new Error("No event");
    return eventId;
  }

  async function eventCount(v: SpineVenue): Promise<number> {
    const [row] = (await pool.query<{ count: number }>("SELECT count(*)::int AS count FROM events WHERE venue_id = $1", [v.venueId])).rows;
    return row?.count ?? 0;
  }

  /** A floor plan of the venue, linked to each of the events. */
  async function planOf(v: SpineVenue, eventIds: readonly string[]): Promise<string> {
    const [plan] = (await pool.query<{ id: string }>(
      "INSERT INTO configurations (space_id, venue_id, name, layout_style) VALUES ($1, $2, 'Fixture plan', 'dinner-rounds') RETURNING id",
      [v.rooms.hall, v.venueId])).rows;
    if (plan === undefined) throw new Error("Plan fixture missing");
    for (const eventId of eventIds) {
      await pool.query("INSERT INTO event_configuration_links (event_id, configuration_id, link_type) VALUES ($1, $2, 'source_configuration')",
        [eventId, plan.id]);
    }
    return plan.id;
  }

  /** An undeleted booking of the enquiry in the event, as an import would write it. */
  async function interestIn(v: SpineVenue, enquiryId: string, eventId: string, room: string): Promise<void> {
    await pool.query(`INSERT INTO bookings (venue_id, space_id, kind, title, starts_at, ends_at, event_id, enquiry_id, created_by)
      VALUES ($1, $2, 'prospect', 'Interest only', $3, $4, $5, $6, $7)`,
    [v.venueId, room, at(12, 3), at(14, 3), eventId, enquiryId, v.admin.id]);
  }

  async function agreementOn(v: SpineVenue, proposalId: string): Promise<void> {
    await pool.query(`INSERT INTO proposal_contract_versions (venue_id, proposal_id, version, proposal_version, proposal_version_hash, document, document_hash)
      VALUES ($1, $2, 1, 1, $3, '{}'::jsonb, $4)`, [v.venueId, proposalId, "a".repeat(64), "b".repeat(64)]);
  }

  async function depositRequestOn(v: SpineVenue, proposalId: string, eventId: string | null, cancelled = false): Promise<string> {
    const [row] = (await pool.query<{ id: string }>(`INSERT INTO proposal_deposit_requests (venue_id, proposal_id, event_id, proposal_version,
        proposal_version_hash, basis, quote_total_minor, amount_minor, currency, cancelled_at)
      VALUES ($1, $2, $3, 1, $4, 'amount', 100000, 25000, 'GBP', CASE WHEN $5 THEN now() END) RETURNING id`,
    [v.venueId, proposalId, eventId, "a".repeat(64), cancelled])).rows;
    if (row === undefined) throw new Error("Deposit request fixture missing");
    return row.id;
  }

  /** A venue's deal in an event of its own, as POST /opportunities makes one. */
  async function dealInAnEvent(v: SpineVenue, title = "Ceilidh"): Promise<{ readonly id: string; readonly eventId: string }> {
    const response = await createDeal(v, { title });
    expect(response.statusCode, response.body).toBe(201);
    const { id } = response.json<{ data: { opportunity: { id: string } } }>().data.opportunity;
    return { id, eventId: known(await eventOf("opportunities", id)) };
  }

  interface EventRow {
    readonly name: string; readonly client_name: string | null; readonly event_type: string | null; readonly status: string;
    readonly created_by: string | null; readonly made_for_kind: string | null; readonly made_for_id: string | null; readonly phases: number;
  }

  async function eventRow(eventId: string | null): Promise<EventRow> {
    const [row] = (await pool.query<EventRow>(`SELECT name, client_name, event_type, status, created_by, made_for_kind, made_for_id,
      (SELECT count(*)::int FROM event_phases p WHERE p.event_id = e.id) AS phases FROM events e WHERE id = $1`, [known(eventId)])).rows;
    if (row === undefined) throw new Error("Missing event");
    return row;
  }

  const join = async (): Promise<void> => { await pool.query("SELECT * FROM spine_join_old_records()"); };

  async function questionsOn(id: string): Promise<readonly string[]> {
    return (await pool.query<{ reason: string }>(
      "SELECT reason FROM event_link_reviews WHERE subject_id = $1 AND resolved_at IS NULL", [id])).rows.map((row) => row.reason);
  }

  async function announcedOn(proposalId: string): Promise<readonly (string | null)[]> {
    return (await pool.query<{ event_id: string }>(
      "SELECT event_id FROM event_plan_changes WHERE proposal_id = $1 ORDER BY created_at, id", [proposalId])).rows.map((row) => row.event_id);
  }

  async function blocked(count: number): Promise<void> {
    await expect.poll(async () => Number((await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
      [APPLICATION_NAME])).rows[0]?.count), { timeout: 10_000 }).toBe(count);
  }

  /** Runs `work` while another transaction holds the row, then lets it go. */
  async function whileHeld(table: "enquiries" | "proposals", id: string, work: (client: PoolClient) => Promise<void>): Promise<void> {
    const client = await pool.connect();
    await client.query("BEGIN");
    try {
      await client.query(`SELECT id FROM ${table} WHERE id = $1 FOR NO KEY UPDATE`, [id]);
      await work(client);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  }

  /** None of the venue's records is without the event it must have, and none disagrees. */
  async function countHolds(v: SpineVenue): Promise<void> {
    const counts = await readSpineInvariant(spine.db, v.venueId);
    expect(spineInvariantHolds(counts), JSON.stringify(counts)).toBe(true);
  }

  // -- As it is made -----------------------------------------------------------

  it("a proposal for a deal takes the deal's event; for an enquiry alone, the enquiry's, made with it when it had none; from a plan alone, none", async () => {
    const v = await venue("made");
    const deal = await dealInAnEvent(v);
    expect((await create(v, { opportunityId: deal.id })).eventId).toBe(deal.eventId);

    const worked = await enquiryIn(pool, v.venueId);
    const itsEvent = await eventIn(pool, v.venueId, "Theirs");
    await link(pool, "enquiries", worked, itsEvent);
    expect((await create(v, { enquiryId: worked })).eventId).toBe(itsEvent);

    const before = await eventCount(v);
    const fresh = await enquiryIn(pool, v.venueId);
    const first = await create(v, { enquiryId: fresh });
    expect(await eventOf("enquiries", fresh)).toBe(known(first.eventId));
    expect(await eventRow(first.eventId)).toMatchObject({ made_for_kind: "enquiry", made_for_id: fresh, created_by: v.admin.id, status: "draft",
      name: "Fixture enquirer — Wedding", client_name: "Fixture enquirer", event_type: "wedding", phases: DEFAULT_EVENT_PHASE_TEMPLATE.length });
    // A second for the same enquiry is on the same event.
    expect((await create(v, { enquiryId: fresh })).eventId).toBe(first.eventId);
    expect(await eventCount(v)).toBe(before + 1);

    expect((await create(v, { configurationId: await planOf(v, [itsEvent]) })).eventId).toBeNull();
    expect((await create(v)).eventId).toBeNull();
    await countHolds(v);
  });

  it("a proposal for a closed enquiry that reaches no event gets one with its enquiry; for a draft or a request, one of its own", async () => {
    const v = await venue("made for others");
    const closed = await enquiryIn(pool, v.venueId, "rejected");
    const forClosed = await create(v, { enquiryId: closed });
    expect(await eventOf("enquiries", closed)).toBe(known(forClosed.eventId));

    const request = await enquiryIn(pool, v.venueId, "submitted", "venue-access");
    const forRequest = await create(v, { enquiryId: request, title: "A tour and lunch" });
    expect(await eventOf("enquiries", request)).toBeNull();
    expect(await eventRow(forRequest.eventId)).toMatchObject({ name: "A tour and lunch", client_name: "Fixture enquirer",
      made_for_kind: "proposal", made_for_id: forRequest.id, phases: defaultEventPhaseInputs(null).length });
    await countHolds(v);
  });

  it("is still made, with no event, when its enquiry reaches several; the join lists the enquiry", async () => {
    const v = await venue("several");
    const enquiryId = await enquiryIn(pool, v.venueId);
    await interestIn(v, enquiryId, await eventIn(pool, v.venueId, "One"), v.rooms.saloon);
    await interestIn(v, enquiryId, await eventIn(pool, v.venueId, "Another"), v.rooms.reception);
    const made = await create(v, { enquiryId });
    expect(made.eventId).toBeNull();
    expect(await eventOf("enquiries", enquiryId)).toBeNull();
    expect(await eventCount(v)).toBe(2);
    await join();
    expect(await questionsOn(enquiryId)).toEqual(["reaches_many_events"]);
    expect(await eventOf("proposals", made.id)).toBeNull();
  });

  it("is still made, with no event, for a deal that has none yet; the join gives both the same one", async () => {
    const v = await venue("waits");
    const dealId = await dealIn(pool, v.venueId, "qualified");
    const made = await create(v, { opportunityId: dealId });
    expect(made.eventId).toBeNull();
    expect(await eventCount(v)).toBe(0);
    await join();
    expect(await eventOf("proposals", made.id)).toBe(known(await eventOf("opportunities", dealId)));
  });

  // -- As it is sent -----------------------------------------------------------

  const SENDS = [
    ["moved to sent", (v: SpineVenue, id: string) => move(bearer(v.admin), id, "sent"), 200],
    ["sent by a client link", shareLink, 201],
  ] as const;

  it.each(SENDS)("made from a plan alone and %s, it takes the one event its plan is linked to, or one of its own", async (_words, send, status) => {
    const v = await venue("sent");
    const eventId = await eventIn(pool, v.venueId, "The plan's");
    const planned = await withVersion((await create(v, { configurationId: await planOf(v, [eventId]) })).id);
    const answer = await send(v, planned);
    expect(answer.statusCode, answer.body).toBe(status);
    expect(await eventOf("proposals", planned)).toBe(eventId);
    expect(answer.body).toContain(`"eventId":"${eventId}"`);

    const alone = await withVersion((await create(v)).id);
    expect((await send(v, alone)).statusCode).toBe(status);
    expect(await eventRow(await eventOf("proposals", alone))).toMatchObject({ name: "Burns Supper", client_name: null, event_type: null,
      made_for_kind: "proposal", made_for_id: alone, created_by: v.admin.id, phases: defaultEventPhaseInputs(null).length });
    expect(await eventCount(v)).toBe(2);
    await countHolds(v);
  });

  it.each(SENDS)("made from a plan linked to two events and %s, it is sent with no event, and the join lists it", async (_words, send, status) => {
    const v = await venue("sent on two");
    const planId = await planOf(v, [await eventIn(pool, v.venueId, "One"), await eventIn(pool, v.venueId, "Another")]);
    const id = await withVersion((await create(v, { configurationId: planId })).id);
    expect((await send(v, id)).statusCode).toBe(status);
    expect(await eventOf("proposals", id)).toBeNull();
    expect(await eventCount(v)).toBe(2);
    await join();
    expect(await questionsOn(id)).toEqual(["reaches_many_events"]);
  });

  it("marked accepted or as having changes asked for by an admin, without a send, it is given its event; marked declined, none", async () => {
    const v = await venue("answered without a send");
    for (const status of ["accepted", "changes_requested"]) {
      const id = await withVersion((await create(v)).id);
      expect((await move(platformAdmin(v.admin), id, status)).statusCode).toBe(200);
      expect(await eventRow(await eventOf("proposals", id)), status).toMatchObject({ made_for_kind: "proposal", made_for_id: id });
    }
    const over = await withVersion((await create(v)).id);
    expect((await move(platformAdmin(v.admin), over, "declined")).statusCode).toBe(200);
    expect(await eventOf("proposals", over)).toBeNull();
    await countHolds(v);
  });

  it("a deposit request in force that names no event takes the one its proposal is given; a withdrawn one is left", async () => {
    const v = await venue("request follows");
    const id = await withVersion(await proposalIn(pool, v.venueId, "changes_requested"));
    const withdrawn = await depositRequestOn(v, id, null, true);
    const inForce = await depositRequestOn(v, id, null);
    expect((await shareLink(v, id)).statusCode).toBe(201);
    expect(await eventOf("proposal_deposit_requests", inForce)).toBe(known(await eventOf("proposals", id)));
    expect(await eventOf("proposal_deposit_requests", withdrawn)).toBeNull();
  });

  // -- As it is edited -----------------------------------------------------------

  it("another deal moves its event with it; its links taken away, a title or a plan leave it where it is", async () => {
    const v = await venue("moved");
    const [first, second] = [await dealInAnEvent(v, "First"), await dealInAnEvent(v, "Second")];
    const { id } = await create(v, { opportunityId: first.id });
    expect(answered(await patchRaw(bearer(v.admin), id, { opportunityId: second.id }), 200).eventId).toBe(second.eventId);
    expect(await eventOf("proposals", id)).toBe(second.eventId);
    expect(answered(await patchRaw(bearer(v.admin), id, { title: "Burns Supper, revised" }), 200).eventId).toBe(second.eventId);
    expect(answered(await patchRaw(bearer(v.admin), id, { opportunityId: null, enquiryId: null }), 200))
      .toMatchObject({ opportunityId: null, eventId: second.eventId });
    const elsewhere = await planOf(v, [first.eventId]);
    expect(answered(await patchRaw(bearer(v.admin), id, { configurationId: elsewhere }), 200).eventId).toBe(second.eventId);
    expect(await eventCount(v)).toBe(2);
  });

  it("a deal with no event yet leaves it where it is, and the join lists that deal for a person", async () => {
    const v = await venue("moved to a waiting deal");
    const first = await dealInAnEvent(v);
    const { id } = await create(v, { opportunityId: first.id });
    await pool.query("UPDATE opportunities SET stage = 'lost', closed_at = now() WHERE id = $1", [first.id]);
    const waiting = await dealIn(pool, v.venueId, "qualified");
    expect(answered(await patchRaw(bearer(v.admin), id, { opportunityId: waiting }), 200).eventId).toBe(first.eventId);
    await join();
    expect(await eventOf("opportunities", waiting)).toBeNull();
    expect(await questionsOn(waiting)).toEqual(["paths_disagree"]);
    expect(await eventOf("proposals", id)).toBe(first.eventId);
  });

  it("an enquiry named on a draft made from a plan alone gives it its event", async () => {
    const v = await venue("named later");
    const { id } = await create(v);
    const enquiryId = await enquiryIn(pool, v.venueId);
    const eventId = known(answered(await patchRaw(bearer(v.admin), id, { enquiryId }), 200).eventId);
    expect([await eventOf("proposals", id), await eventOf("enquiries", enquiryId)]).toEqual([eventId, eventId]);
    await countHolds(v);
  });

  it("an enquiry that reaches no event joins the one the proposal brings, unless another client is on it: then it gets its own", async () => {
    const v = await venue("brings its own");
    const id = await withVersion((await create(v)).id);
    expect((await shareLink(v, id)).statusCode).toBe(201);
    expect((await move(platformAdmin(v.admin), id, "changes_requested")).statusCode).toBe(200);
    const brought = known(await eventOf("proposals", id));
    const first = await enquiryIn(pool, v.venueId);
    expect(answered(await patchRaw(bearer(v.admin), id, { enquiryId: first }), 200).eventId).toBe(brought);
    expect(await eventOf("enquiries", first)).toBe(brought);
    expect(await eventCount(v)).toBe(1);

    const second = await enquiryIn(pool, v.venueId);
    const moved = known(answered(await patchRaw(bearer(v.admin), id, { enquiryId: second }), 200).eventId);
    expect(moved).not.toBe(brought);
    expect([await eventOf("enquiries", first), await eventOf("enquiries", second)]).toEqual([brought, moved]);
    await countHolds(v);
  });

  it("an enquiry named on a proposal whose event holds a booking nobody's enquiry made, or a client staff gave it, gets its own event; in the event made for the proposal it joins it", async () => {
    const v = await venue("a booking of nobody's enquiry");
    const holdIn = async (eventId: string, room: string): Promise<void> => {
      await pool.query(`INSERT INTO bookings (venue_id, space_id, kind, title, starts_at, ends_at, event_id, created_by)
        VALUES ($1, $2, 'prospect', 'Typed by staff', $3, $4, $5, $6)`, [v.venueId, room, at(12, 3), at(14, 3), eventId, v.admin.id]);
    };
    const askedForChanges = async (body: Record<string, unknown>): Promise<Proposal> => {
      const id = await withVersion((await create(v, body)).id);
      expect((await shareLink(v, id)).statusCode).toBe(201);
      return answered(await move(platformAdmin(v.admin), id, "changes_requested"), 200);
    };
    const theirs = await eventIn(pool, v.venueId, "Somebody's lunch");
    await holdIn(theirs, v.rooms.saloon);
    const onTheirs = await askedForChanges({ configurationId: await planOf(v, [theirs]) });
    expect(onTheirs.eventId).toBe(theirs);
    const first = await enquiryIn(pool, v.venueId);
    const moved = known(answered(await patchRaw(bearer(v.admin), onTheirs.id, { enquiryId: first }), 200).eventId);
    expect(moved).not.toBe(theirs);
    expect(await eventOf("enquiries", first)).toBe(moved);

    const named = await eventIn(pool, v.venueId, "Another lunch");
    await pool.query("UPDATE events SET client_name = 'Typed by staff' WHERE id = $1", [named]);
    const onNamed = await askedForChanges({ configurationId: await planOf(v, [named]) });
    const third = await enquiryIn(pool, v.venueId);
    expect(answered(await patchRaw(bearer(v.admin), onNamed.id, { enquiryId: third }), 200).eventId).not.toBe(named);
    expect(await eventOf("enquiries", third)).not.toBe(named);

    const onItsOwn = await askedForChanges({});
    const own = known(onItsOwn.eventId);
    await holdIn(own, v.rooms.reception);
    const second = await enquiryIn(pool, v.venueId);
    expect(answered(await patchRaw(bearer(v.admin), onItsOwn.id, { enquiryId: second }), 200).eventId).toBe(own);
    expect(await eventOf("enquiries", second)).toBe(own);
    await countHolds(v);
  });

  /** An enquiry that books nothing, from this person: a deal or proposal for it gets an event of its own. */
  async function requestFrom(v: SpineVenue, name: string, eventType = "venue-access"): Promise<string> {
    const id = await enquiryIn(pool, v.venueId, "submitted", eventType);
    await pool.query("UPDATE enquiries SET name = $2 WHERE id = $1", [id, name]);
    return id;
  }

  it.each(["proposal", "deal"] as const)("the client name on the event made for a %s follows its own enquiry, but for a name typed since", async (kind) => {
    const v = await venue(`whose name, a ${kind}`);
    const field = kind === "deal" ? "sourceEnquiryId" : "enquiryId";
    const made = async (enquiryId: string): Promise<{ readonly url: string; readonly eventId: string }> => {
      const response = await (kind === "deal" ? createDeal(v, { [field]: enquiryId }) : createRaw(v, { [field]: enquiryId }));
      expect(response.statusCode, response.body).toBe(201);
      const id = kind === "deal" ? response.json<{ data: { opportunity: { id: string } } }>().data.opportunity.id : response.json<{ data: { id: string } }>().data.id;
      return { url: kind === "deal" ? `/opportunities/${id}` : `/proposals/${id}`, eventId: known(await eventOf(kind === "deal" ? "opportunities" : "proposals", id)) };
    };
    const give = async (url: string, enquiryId: string | null): Promise<void> => {
      const response = await call("PATCH", bearer(v.admin), url, { [field]: enquiryId });
      expect(response.statusCode, response.body).toBe(200);
    };
    const clientOf = async (eventId: string): Promise<string | null> => (await eventRow(eventId)).client_name;
    const ada = await requestFrom(v, "Ada Firstclient");

    const taken = await made(ada);
    expect(await clientOf(taken.eventId)).toBe("Ada Firstclient");
    await give(taken.url, ada);
    expect(await clientOf(taken.eventId)).toBe("Ada Firstclient");
    await give(taken.url, null);
    expect(await clientOf(taken.eventId)).toBeNull();

    const given = await made(ada);
    await give(given.url, await requestFrom(v, "Ben Nextclient"));
    expect(await clientOf(given.eventId)).toBe("Ben Nextclient");
    // A second change follows the first.
    await give(given.url, null);
    expect(await clientOf(given.eventId)).toBeNull();

    const typed = await made(ada);
    await pool.query("UPDATE events SET client_name = 'The Firstclient party' WHERE id = $1", [typed.eventId]);
    await give(typed.url, null);
    expect(await clientOf(typed.eventId)).toBe("The Firstclient party");
  });

  it.each(["proposal", "deal"] as const)("an event that another enquiry is on takes no client name from the %s's next one", async (kind) => {
    const v = await venue(`another enquiry is on it, a ${kind}`);
    const field = kind === "deal" ? "sourceEnquiryId" : "enquiryId";
    const ada = await requestFrom(v, "Ada Firstclient");
    const response = await (kind === "deal" ? createDeal(v, { [field]: ada }) : createRaw(v, { [field]: ada }));
    expect(response.statusCode, response.body).toBe(201);
    const id = kind === "deal" ? response.json<{ data: { opportunity: { id: string } } }>().data.opportunity.id : response.json<{ data: { id: string } }>().data.id;
    const eventId = known(await eventOf(kind === "deal" ? "opportunities" : "proposals", id));
    await link(pool, "enquiries", ada, eventId);
    const next = await call("PATCH", bearer(v.admin), kind === "deal" ? `/opportunities/${id}` : `/proposals/${id}`, { [field]: await requestFrom(v, "Ben Nextclient") });
    expect(next.statusCode, next.body).toBe(200);
    expect((await eventRow(eventId)).client_name).toBeNull();
  });

  it("a proposal that moves to its new enquiry's event leaves no client's name on the event it was made one of", async () => {
    const v = await venue("left behind");
    const { id, eventId } = await create(v, { enquiryId: await requestFrom(v, "Ada Firstclient") });
    const next = await requestFrom(v, "Ben Nextclient", "wedding");
    const theirs = await eventIn(pool, v.venueId, "Theirs");
    await pool.query("UPDATE events SET client_name = 'As staff typed it' WHERE id = $1", [theirs]);
    await link(pool, "enquiries", next, theirs);
    expect(answered(await patchRaw(bearer(v.admin), id, { enquiryId: next }), 200).eventId).toBe(theirs);
    expect((await eventRow(eventId)).client_name).toBeNull();
    expect((await eventRow(theirs)).client_name).toBe("As staff typed it");
  });

  it("an enquiry whose dates sit in an event takes the proposal there with it; one that reaches several leaves both as they were", async () => {
    const v = await venue("moved to an enquiry");
    const first = await dealInAnEvent(v);
    const { id } = await create(v, { opportunityId: first.id });
    const held = await eventIn(pool, v.venueId, "Held");
    const enquiryId = await enquiryIn(pool, v.venueId);
    await interestIn(v, enquiryId, held, v.rooms.saloon);
    expect(answered(await patchRaw(bearer(v.admin), id, { opportunityId: null, enquiryId }), 200).eventId).toBe(held);
    expect(await eventOf("enquiries", enquiryId)).toBe(held);

    const several = await enquiryIn(pool, v.venueId);
    await interestIn(v, several, first.eventId, v.rooms.saloon);
    await interestIn(v, several, await eventIn(pool, v.venueId, "Another"), v.rooms.reception);
    expect(answered(await patchRaw(bearer(v.admin), id, { enquiryId: several }), 200).eventId).toBe(held);
    expect(await eventOf("enquiries", several)).toBeNull();
  });

  it.each([
    ["an agreement", async (v: SpineVenue, id: string) => { await agreementOn(v, id); }],
    ["a deposit request in force", async (v: SpineVenue, id: string, eventId: string) => { await depositRequestOn(v, id, eventId); }],
  ] as const)("with %s, an edit that would move its event is refused and keeps nothing it wrote; one that would not is made", async (_words, agree) => {
    const v = await venue("fixed");
    const first = await dealInAnEvent(v);
    const { id } = await create(v, { opportunityId: first.id });
    await withVersion(id);
    expect((await move(platformAdmin(v.admin), id, "accepted")).statusCode).toBe(200);
    await agree(v, id, first.eventId);
    const enquiryId = await enquiryIn(pool, v.venueId);
    const before = await eventCount(v);

    // The enquiry reaches no event, so an event is made for it on the way: refused, neither is kept.
    const refused = await patchRaw(platformAdmin(v.admin), id, { opportunityId: null, enquiryId, title: "Another client's" });
    expect(refused.statusCode, refused.body).toBe(409);
    expect(refused.json<unknown>()).toEqual(PROPOSAL_EVENT_FIXED);
    expect(await eventCount(v)).toBe(before);
    expect(await eventOf("enquiries", enquiryId)).toBeNull();
    const [row] = (await pool.query<Record<string, unknown>>("SELECT title, opportunity_id, enquiry_id, event_id FROM proposals WHERE id = $1", [id])).rows;
    expect(row).toEqual({ title: "Burns Supper", opportunity_id: first.id, enquiry_id: null, event_id: first.eventId });

    expect(answered(await patchRaw(platformAdmin(v.admin), id, { title: "Burns Supper, revised" }), 200).eventId).toBe(first.eventId);
    expect(answered(await patchRaw(platformAdmin(v.admin), id, { opportunityId: null }), 200)).toMatchObject({ opportunityId: null, eventId: first.eventId });
  });

  it("a withdrawn deposit request does not hold its event", async () => {
    const v = await venue("withdrawn request");
    const [first, second] = [await dealInAnEvent(v, "First"), await dealInAnEvent(v, "Second")];
    const { id } = await create(v, { opportunityId: first.id });
    await depositRequestOn(v, id, first.eventId, true);
    expect(answered(await patchRaw(bearer(v.admin), id, { opportunityId: second.id }), 200).eventId).toBe(second.eventId);
  });

  it("links that contradict each other are refused under the lock, and nothing is changed", async () => {
    const v = await venue("contradiction");
    const first = await dealInAnEvent(v);
    const { id } = await create(v, { opportunityId: first.id });
    const refused = await patchRaw(bearer(v.admin), id, { enquiryId: await enquiryIn(pool, v.venueId), title: "Not kept" });
    expect(refused.statusCode, refused.body).toBe(422);
    expect(refused.json<{ code: string }>().code).toBe("LINK_MISMATCH");
    const [row] = (await pool.query<Record<string, unknown>>("SELECT title, enquiry_id, event_id FROM proposals WHERE id = $1", [id])).rows;
    expect(row).toEqual({ title: "Burns Supper", enquiry_id: null, event_id: first.eventId });
  });

  // -- Where it is announced -----------------------------------------------------

  it("a change by staff is announced on its own event: with no plan, and with a plan linked to another", async () => {
    const v = await venue("announced");
    const deal = await dealInAnEvent(v);
    const { id } = await create(v, { opportunityId: deal.id });
    expect((await patchRaw(bearer(v.admin), id, { title: "Burns Supper, revised" })).statusCode).toBe(200);
    expect(await announcedOn(id)).toEqual([deal.eventId]);

    const other = await eventIn(pool, v.venueId, "The plan's");
    await pool.query("UPDATE proposals SET configuration_id = $2 WHERE id = $1", [id, await planOf(v, [other])]);
    expect((await patchRaw(bearer(v.admin), id, { title: "Burns Supper, again" })).statusCode).toBe(200);
    expect(await announcedOn(id)).toEqual([deal.eventId, deal.eventId]);
  });

  it("a send that gives it its event is announced there; a draft with none is announced nowhere", async () => {
    const v = await venue("announced as sent");
    const eventId = await eventIn(pool, v.venueId, "The plan's");
    const id = await withVersion((await create(v, { configurationId: await planOf(v, [eventId]) })).id);
    expect((await patchRaw(bearer(v.admin), id, { title: "A sketch" })).statusCode).toBe(200);
    expect(await announcedOn(id)).toEqual([]);
    expect((await shareLink(v, id)).statusCode).toBe(201);
    expect(await announcedOn(id)).toEqual([eventId]);
  });

  it("nothing in the proposal or deposit routes reads a proposal's event through its plan", () => {
    for (const file of ["routes/proposals.ts", "routes/deposits.ts"]) {
      expect(readFileSync(resolve(import.meta.dirname, "..", file), "utf8"), file).not.toMatch(/eventConfigurationLinks|event_configuration_links/u);
    }
  });

  // -- The order locks are taken in ------------------------------------------------

  it.each([
    ["making", (v: SpineVenue, _id: string, enquiryId: string) => createRaw(v, { enquiryId }), 201],
    ["editing", (v: SpineVenue, id: string, enquiryId: string) => patchRaw(bearer(v.admin), id, { enquiryId }), 200],
  ] as const)("%s a proposal for an enquiry waits for the enquiry before it writes the proposal", async (_words, act, status) => {
    const v = await venue("lock order");
    const { id } = await create(v);
    const enquiryId = await enquiryIn(pool, v.venueId);
    let acting: Promise<LightMyRequestResponse> | undefined;
    let waiting: readonly string[] = [];
    try {
      await whileHeld("enquiries", enquiryId, async (client) => {
        acting = act(v, id, enquiryId);
        await blocked(1);
        waiting = (await pool.query<{ query: string }>(
          "SELECT query FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [APPLICATION_NAME])).rows.map((row) => row.query);
        await client.query("COMMIT");
      });
    } finally {
      await Promise.allSettled([acting]);
    }
    expect(waiting).toEqual([expect.stringMatching(/from "enquiries" .* for no key update/u)]);
    expect((await acting)?.statusCode).toBe(status);
    expect(await eventOf("enquiries", enquiryId)).not.toBeNull();
  }, 30_000);

  it("an edit that meets a colleague's send changes nothing and says so", async () => {
    const v = await venue("edit meets send");
    const deal = await dealInAnEvent(v);
    const id = await withVersion((await create(v)).id);
    let editing: Promise<LightMyRequestResponse> | undefined;
    try {
      await whileHeld("proposals", id, async (client) => {
        editing = patchRaw(bearer(v.admin), id, { opportunityId: deal.id, title: "Not kept" });
        await blocked(1);
        await client.query("UPDATE proposals SET status = 'sent', sent_at = now() WHERE id = $1", [id]);
        await client.query("COMMIT");
      });
    } finally {
      await Promise.allSettled([editing]);
    }
    const response = await editing;
    expect(response?.statusCode, response?.body).toBe(409);
    expect(response?.json<{ code: string }>().code).toBe("PROPOSAL_STATUS_CHANGED");
    const [row] = (await pool.query<Record<string, unknown>>("SELECT title, opportunity_id FROM proposals WHERE id = $1", [id])).rows;
    expect(row).toEqual({ title: "Burns Supper", opportunity_id: null });
  }, 30_000);

  // -- Acts at the same moment -------------------------------------------------------

  const statuses = (answers: readonly LightMyRequestResponse[]): readonly number[] => answers.map((answer) => answer.statusCode);
  const bodies = (answers: readonly LightMyRequestResponse[]): string => answers.map((answer) => answer.body).join("\n");

  it.each(["made", "edited"] as const)("a proposal %s while another transaction holds its event and then its plan is answered \"try again\", not an error", async (how) => {
    const v = await venue(`a ring of two, ${how}`);
    const eventId = await eventIn(pool, v.venueId, "Theirs");
    const plan = await planOf(v, []);
    const enquiryId = await enquiryIn(pool, v.venueId);
    await pool.query("UPDATE enquiries SET configuration_id = $2 WHERE id = $1", [enquiryId, plan]);
    await link(pool, "enquiries", enquiryId, eventId);
    const draft = await create(v);
    // PostgreSQL looks for a ring once a wait has lasted so long, and ends the one that looks: the request, on
    // connections of its own, looks after 3 s, which leaves a busy machine time to close the ring first.
    const waiting = new Pool({ connectionString: spine.url, application_name: APPLICATION_NAME, max: 2, options: "-c deadlock_timeout=3s" });
    const patient = Fastify();
    await patient.register(proposalRoutes, { db: drizzle(waiting, { schema }), prefix: "/proposals" });
    const other = await pool.connect();
    try {
      await other.query("BEGIN");
      await other.query("SET LOCAL deadlock_timeout = '20s'");
      await other.query("SELECT id FROM events WHERE id = $1 FOR UPDATE", [eventId]);
      const writing: Promise<LightMyRequestResponse> = patient.inject({
        headers: { ...bearer(v.admin) },
        ...(how === "made" ? { method: "POST", url: "/proposals", payload: { venueId: v.venueId, title: "Burns Supper", enquiryId } }
          : { method: "PATCH", url: `/proposals/${draft.id}`, payload: { enquiryId } }),
      });
      await blocked(1);
      await other.query("SELECT id FROM configurations WHERE id = $1 FOR UPDATE", [plan]);
      const response = await writing;
      expect(response.statusCode, response.body).toBe(409);
      expect(response.json<{ code: string }>().code).toBe("RETRY");
    } finally {
      await other.query("ROLLBACK");
      other.release();
      await patient.close();
      await waiting.end();
    }
    expect([await eventOf("proposals", draft.id), await eventOf("enquiries", enquiryId)]).toEqual([null, eventId]);
    expect((await pool.query("SELECT 1 FROM proposals WHERE venue_id = $1", [v.venueId])).rowCount).toBe(1);
  }, 30_000);

  it("a deal's edit that meets another edit of its enquiry is answered \"try again\", and changes nothing", async () => {
    const v = await venue("two edits of a deal's enquiry");
    const ada = await requestFrom(v, "Ada Firstclient");
    const ben = await requestFrom(v, "Ben Nextclient");
    const response = await createDeal(v, { sourceEnquiryId: ada });
    expect(response.statusCode, response.body).toBe(201);
    const { id } = response.json<{ data: { opportunity: { id: string } } }>().data.opportunity;
    let editing: Promise<LightMyRequestResponse> | undefined;
    const colleague = await pool.connect();
    try {
      await colleague.query("BEGIN");
      await colleague.query("SELECT id FROM enquiries WHERE id = $1 FOR NO KEY UPDATE", [ada]);
      editing = call("PATCH", bearer(v.admin), `/opportunities/${id}`, { sourceEnquiryId: null, title: "Mine" });
      await blocked(1);
      await colleague.query("UPDATE opportunities SET source_enquiry_id = $2 WHERE id = $1", [id, ben]);
      await colleague.query("COMMIT");
    } finally {
      colleague.release();
    }
    const answer = await editing;
    expect(answer.statusCode, answer.body).toBe(409);
    expect(answer.json<{ code: string }>().code).toBe("RETRY");
    const [row] = (await pool.query("SELECT title, source_enquiry_id FROM opportunities WHERE id = $1", [id])).rows;
    expect(row).toEqual({ title: "Other route", source_enquiry_id: ben });
  });

  it("two replies reported at once make one event", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const v = await venue("two replies");
      const enquiryId = await enquiryIn(pool, v.venueId);
      const answers = await Promise.all([reportReply(v, enquiryId), reportReply(v, enquiryId)]);
      expect(answers.every((answer) => answer.statusCode < 500), bodies(answers)).toBe(true);
      expect(statuses(answers)).toContain(200);
      expect(await eventCount(v)).toBe(1);
      await countHolds(v);
    }
  }, 60_000);

  it("a reply, a hold, a deal and a proposal at once on one enquiry all finish, on one event", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const v = await venue("four at once");
      const enquiryId = await enquiryIn(pool, v.venueId);
      const answers = await Promise.all([
        reportReply(v, enquiryId), holdFromEnquiry(v, enquiryId), dealFromEnquiry(v, enquiryId), createRaw(v, { enquiryId })]);
      expect(statuses(answers), bodies(answers)).toEqual([200, 201, 201, 201]);
      const eventId = known(await eventOf("enquiries", enquiryId));
      expect(await eventCount(v)).toBe(1);
      for (const table of ["bookings", "opportunities", "proposals"]) {
        const { rows } = await pool.query<{ event_id: string | null }>(`SELECT event_id FROM ${table} WHERE venue_id = $1`, [v.venueId]);
        expect(rows, table).toEqual([{ event_id: eventId }]);
      }
      await countHolds(v);
    }
  }, 120_000);

  it("a proposal with no event sent while a hold is placed on its enquiry: both finish, on one event", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const v = await venue("send and hold");
      const enquiryId = await enquiryIn(pool, v.venueId);
      // As a proposal the join has not reached yet: made before proposals took their events.
      const id = await withVersion(await proposalIn(pool, v.venueId, "draft", { enquiryId }));
      const answers = await Promise.all([shareLink(v, id), holdFromEnquiry(v, enquiryId)]);
      expect(statuses(answers), bodies(answers)).toEqual([201, 201]);
      expect(await eventCount(v)).toBe(1);
      expect(await eventOf("proposals", id)).toBe(known(await eventOf("enquiries", enquiryId)));
      await countHolds(v);
    }
  }, 120_000);

  it("two deals pressed at once from one enquiry by two routes: one open deal stands, and neither press is a 500", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const v = await venue("two deals");
      const enquiryId = await enquiryIn(pool, v.venueId);
      const answers = await Promise.all([dealFromEnquiry(v, enquiryId), createDeal(v, { sourceEnquiryId: enquiryId })]);
      // The enquiry's route wins and the other is refused; or the other wins, and the enquiry's route is refused or,
      // reading after it, answers the deal it finds.
      expect([[201, 409], [200, 201], [409, 201]], bodies(answers)).toContainEqual(statuses(answers));
      const { rows } = await pool.query<{ event_id: string | null }>("SELECT event_id FROM opportunities WHERE venue_id = $1", [v.venueId]);
      expect(rows).toEqual([{ event_id: known(await eventOf("enquiries", enquiryId)) }]);
      expect(await eventCount(v)).toBe(1);
    }
  }, 120_000);

  it("two proposals named on each other's enquiries at once both finish, each with its enquiry", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const v = await venue("crossed edits");
      const enquiries = [await enquiryIn(pool, v.venueId), await enquiryIn(pool, v.venueId)] as const;
      const made = [await create(v, { enquiryId: enquiries[0] }), await create(v, { enquiryId: enquiries[1] })] as const;
      const answers = await Promise.all([
        patchRaw(bearer(v.admin), made[0].id, { enquiryId: enquiries[1] }), patchRaw(bearer(v.admin), made[1].id, { enquiryId: enquiries[0] })]);
      expect(statuses(answers), bodies(answers)).toEqual([200, 200]);
      expect(await eventOf("proposals", made[0].id)).toBe(await eventOf("enquiries", enquiries[1]));
      expect(await eventOf("proposals", made[1].id)).toBe(await eventOf("enquiries", enquiries[0]));
      expect(await eventCount(v)).toBe(2);
    }
  }, 120_000);

  it("a proposal and a deal made while the join runs over their enquiry: all finish, and the next run leaves one event", async () => {
    for (let round = 0; round < ROUNDS; round += 1) {
      const v = await venue("beside the join");
      const enquiryId = await enquiryIn(pool, v.venueId);
      // Work from before the writers: the join has this enquiry to settle as they act on it.
      const old = await proposalIn(pool, v.venueId, "sent", { enquiryId });
      const [, ...answers] = await Promise.all([join(), createRaw(v, { enquiryId }), dealFromEnquiry(v, enquiryId)]);
      expect(statuses(answers), bodies(answers)).toEqual([201, 201]);
      await join();
      const eventId = known(await eventOf("enquiries", enquiryId));
      expect(await eventOf("proposals", old)).toBe(eventId);
      expect(await eventCount(v)).toBe(1);
      await countHolds(v);
    }
  }, 120_000);
});
