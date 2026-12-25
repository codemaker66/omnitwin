import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { isBookingEnquiry } from "@omnitwin/types";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { bookingRoutes } from "../routes/bookings.js";
import { crmRoutes } from "../routes/crm.js";
import { enquiryRoutes } from "../routes/enquiries.js";
import { opportunityRoutes } from "../routes/opportunities.js";
import { proposalRoutes } from "../routes/proposals.js";
import { ErasureMovedOn, eraseLockedPerson, findPersonRecords, lastInTouch, type ErasureOutcome, type ErasureRecords } from "../services/people-erasure.js";
import { applyPersonMerge, isMergeFailure, isUndoFailure, undoPersonMerge } from "../services/people-merge.js";
import { lockPerson } from "../services/people-records.js";
import { event as eventIn, platformTarget, venue as venueIn, type SpineVenue } from "./helpers/event-spine-fixtures.js";

// ---------------------------------------------------------------------------
// Erasing a person reaches the records that were theirs once: a deal or a
// proposal given to another client since, and the event a date of theirs was
// moved out of. Each keeps its own words when it is given on, so the person's
// name has to leave it with the rest; and it stays the other client's, so it
// neither keeps the person nor counts as contact with them.
//
// Every act is the route staff use. The shared platform database: each case
// has a venue of its own, and nothing here runs the join or the nightly pass.
// ---------------------------------------------------------------------------

const target = platformTarget();

describe.skipIf(target === undefined)("an erasure reaches the records a person had once", { timeout: 60_000 }, () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;

  beforeAll(async () => {
    pool = new Pool({ connectionString: target, max: 6, application_name: "erasure_given_on", options: "-c statement_timeout=30000 -c lock_timeout=20000" });
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(enquiryRoutes, { db, prefix: "/enquiries" });
    await server.register(crmRoutes, { db, prefix: "/crm" });
    await server.register(opportunityRoutes, { db, prefix: "/opportunities" });
    await server.register(proposalRoutes, { db, prefix: "/proposals" });
    await server.register(bookingRoutes, { db, prefix: "/bookings" });
    await server.ready();
  }, 60_000);
  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  async function ask(v: SpineVenue, method: "POST" | "PATCH", url: string, payload: Record<string, unknown> = {}): Promise<LightMyRequestResponse> {
    return server.inject({ method, url, payload, headers: {
      authorization: `Bearer ${JSON.stringify({ ...v.admin, email: `${v.admin.id}@given-on.invalid` })}`,
    } });
  }

  async function done(v: SpineVenue, method: "POST" | "PATCH", url: string, payload: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const response = await ask(v, method, url, payload);
    expect([200, 201], `${method} ${url}: ${response.body}`).toContain(response.statusCode);
    return response.json<{ data: Record<string, unknown> }>().data;
  }

  function idOf(row: unknown, field = "id"): string {
    const found = typeof row === "object" && row !== null ? (row as Record<string, unknown>)[field] : undefined;
    if (typeof found !== "string") throw new Error(`No ${field}`);
    return found;
  }

  async function value(text: string, values: readonly unknown[]): Promise<unknown> {
    const [row] = (await pool.query<{ value: unknown }>(text, [...values])).rows;
    return row?.value;
  }

  interface Client { readonly personId: string; readonly enquiryId: string }

  /** A person of the People Book and their enquiry, open. */
  async function client(v: SpineVenue, name: string, eventType = "wedding"): Promise<Client> {
    const enquiryId = randomUUID();
    const personId = idOf((await pool.query("INSERT INTO contacts (venue_id, name) VALUES ($1, $2) RETURNING id", [v.venueId, name])).rows[0]);
    await pool.query(`INSERT INTO enquiries (id, venue_id, space_id, contact_id, state, name, email, event_type)
      VALUES ($1, $2, $3, $4, 'under_review', $5, $6, $7)`, [enquiryId, v.venueId, v.rooms.hall, personId, name, `${enquiryId}@given-on.invalid`, eventType]);
    return { personId, enquiryId };
  }

  /** A deal titled from the enquiry. One that asks to book is given it by the "Create opportunity" press. The press
   *  makes no deal of a request, so a request's is written by hand and names it, with the title the press used to
   *  give: such a deal has an event of its own, not its enquiry's, and the cases look for the name in both. */
  async function dealFrom(v: SpineVenue, enquiryId: string): Promise<{ readonly dealId: string; readonly eventId: string }> {
    const [enquiry] = (await pool.query<{ event_type: string | null; name: string; contact_id: string | null }>(
      "SELECT event_type, name, contact_id FROM enquiries WHERE id = $1", [enquiryId])).rows;
    if (enquiry === undefined) throw new Error("No enquiry");
    const { event_type: eventType, name, contact_id: contactId } = enquiry;
    const { opportunity } = isBookingEnquiry(eventType)
      ? await done(v, "POST", `/crm/from-enquiry/${enquiryId}`)
      : await done(v, "POST", "/opportunities", {
        venueId: v.venueId, title: `${String(eventType)} — ${name}`, sourceEnquiryId: enquiryId, primaryContactId: contactId,
      });
    return { dealId: idOf(opportunity), eventId: idOf(opportunity, "eventId") };
  }

  /** The Pipeline desk's "Start a proposal": titled from the deal. */
  async function proposalFrom(v: SpineVenue, dealId: string): Promise<string> {
    const title = await value("SELECT title AS value FROM opportunities WHERE id = $1", [dealId]);
    return idOf(await done(v, "POST", "/proposals", { venueId: v.venueId, opportunityId: dealId, title: `${String(title)} proposal` }));
  }

  /** A date pencilled for the enquiry, on its first event. */
  let day = 0;
  async function holdFor(v: SpineVenue, enquiryId: string, title?: string): Promise<{ readonly bookingId: string; readonly eventId: string }> {
    day += 1;
    const startsAt = new Date(Date.UTC(2028, 0, day, 12));
    const held = await done(v, "POST", "/bookings/from-enquiry", {
      enquiryId, startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + 4 * 3_600_000).toISOString(),
      decisionAt: "2027-12-01T12:00:00.000Z", ownerUserId: v.admin.id, nextAction: "TEST ONLY ring back", nextActionDueAt: "2027-11-01T12:00:00.000Z",
      ...(title === undefined ? {} : { title }),
    });
    return { bookingId: idOf(held), eventId: idOf(held, "eventId") };
  }

  const names = (eventId: string): Promise<unknown> =>
    value("SELECT row_to_json(e) AS value FROM (SELECT name, client_name FROM events WHERE id = $1) e", [eventId]);

  /** Every place of the venue's own records that still holds the text. */
  async function holding(v: SpineVenue, text: string): Promise<readonly string[]> {
    const { rows } = await pool.query<{ place: string }>(`
      SELECT 'event ' || concat_ws(' / ', name, client_name, notes) AS place FROM events
        WHERE venue_id = $1 AND strpos(concat_ws(' ', name, client_name, notes), $2) > 0
      UNION ALL SELECT 'deal ' || concat_ws(' / ', title, next_action) FROM opportunities
        WHERE venue_id = $1 AND strpos(concat_ws(' ', title, next_action), $2) > 0
      UNION ALL SELECT 'proposal ' || title FROM proposals WHERE venue_id = $1 AND strpos(title, $2) > 0
      UNION ALL SELECT 'version ' || w.version::text FROM proposal_versions w JOIN proposals p ON p.id = w.proposal_id
        WHERE p.venue_id = $1 AND strpos(w.payload::text, $2) > 0
      UNION ALL SELECT 'booking ' || title FROM bookings WHERE venue_id = $1 AND strpos(concat_ws(' ', title, notes), $2) > 0
      UNION ALL SELECT 'change ' || title FROM event_plan_changes WHERE venue_id = $1 AND strpos(concat_ws(' ', title, summary), $2) > 0
      UNION ALL SELECT 'record ' || action FROM general_audit_log WHERE metadata->>'venueId' = $1::text AND strpos(row_to_json(general_audit_log)::text, $2) > 0
      ORDER BY 1`, [v.venueId, text]);
    return rows.map((row) => row.place);
  }

  async function withPerson<T>(v: SpineVenue, personId: string, act: (tx: Parameters<Parameters<Database["transaction"]>[0]>[0], records: ErasureRecords) => Promise<T>): Promise<T> {
    return db.transaction(async (tx) => {
      const lock = await lockPerson(tx, v.venueId, personId);
      if (lock.state !== "live") throw new Error("The person is not live");
      return act(tx, await findPersonRecords(tx, lock.row));
    });
  }

  /** The erase route's own transaction: the person locked, then erased. */
  async function erase(v: SpineVenue, personId: string): Promise<ErasureOutcome> {
    return db.transaction(async (tx) => {
      const lock = await lockPerson(tx, v.venueId, personId);
      if (lock.state !== "live") throw new Error("The person is not live");
      return eraseLockedPerson(tx, lock.row, { actorUserId: v.admin.id, now: new Date() });
    });
  }

  const givenOn = (v: SpineVenue): Promise<unknown> => value(
    "SELECT count(*)::int AS value FROM general_audit_log WHERE action = 'record.given_on' AND metadata->>'venueId' = $1", [v.venueId]);

  it.each([
    ["with an event of its own", "venue-enquiry"], ["on its enquiry's event", "wedding"],
  ])("a deal %s, given to another client: the first client's name leaves its title, its event, its proposals and what they say", async (_where, eventType) => {
    const v = await venueIn(pool, "erasure, a deal given on");
    const jean = await client(v, "Jean Firstclient", eventType);
    const bram = await client(v, "Bram Nextclient", eventType);
    const { dealId, eventId } = await dealFrom(v, jean.enquiryId);
    const before = await proposalFrom(v, dealId);
    await done(v, "PATCH", `/opportunities/${dealId}`, { sourceEnquiryId: bram.enquiryId, primaryContactId: bram.personId });
    // Made since, from the title the deal kept.
    const after = await proposalFrom(v, dealId);
    await done(v, "POST", `/proposals/${after}/versions`, { schemaVersion: "venviewer.proposal-version.v1", title: "For Jean Firstclient",
      clientMessage: "Dear Jean Firstclient", configurationId: null, layoutRevision: null, capacityNote: null, quote: null });
    expect((await holding(v, "Jean Firstclient")).length).toBeGreaterThan(3);

    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect(await holding(v, "Jean Firstclient")).toEqual([]);
    // All of it stays, and stays the other client's.
    expect(await value("SELECT row_to_json(d) AS value FROM (SELECT source_enquiry_id, primary_contact_id, event_id FROM opportunities WHERE id = $1) d", [dealId]))
      .toEqual({ source_enquiry_id: bram.enquiryId, primary_contact_id: bram.personId, event_id: eventId });
    expect(await value("SELECT count(*)::int AS value FROM proposals WHERE id = ANY($1::uuid[])", [[before, after]])).toBe(2);
    expect(await value("SELECT name AS value FROM contacts WHERE id = $1", [bram.personId])).toBe("Bram Nextclient");
  });

  it("a deal with no enquiry, given to another client by its contact alone", async () => {
    const v = await venueIn(pool, "erasure, a deal led by someone else since");
    const jean = await client(v, "Jean Ledfirst");
    const bram = await client(v, "Bram Leadsnow");
    const { opportunity } = await done(v, "POST", "/opportunities", { venueId: v.venueId, title: "Jean Ledfirst's anniversary", primaryContactId: jean.personId });
    const dealId = idOf(opportunity);
    await done(v, "PATCH", `/opportunities/${dealId}`, { primaryContactId: bram.personId });
    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect(await holding(v, "Jean Ledfirst")).toEqual([]);
  });

  it("a deal of a person merged into another, given on, once the merge is undone: the name in it is still found as theirs", async () => {
    const v = await venueIn(pool, "erasure, a merge undone after a deal was given on");
    const jean = await client(v, "Jean Mergedonce");
    const kept = await client(v, "Jeanie Survivor");
    const bram = await client(v, "Bram Leadsitnow");
    const { opportunity } = await done(v, "POST", "/opportunities", { venueId: v.venueId, title: "Jean Mergedonce's anniversary", primaryContactId: jean.personId });
    const merge = await applyPersonMerge(db, v.venueId, jean.personId, kept.personId, v.admin.id);
    if (isMergeFailure(merge)) throw new Error(`The merge was refused: ${merge.kind}`);
    await done(v, "PATCH", `/opportunities/${idOf(opportunity)}`, { primaryContactId: bram.personId });
    const undone = await undoPersonMerge(db, v.venueId, merge.mergeId, v.admin.id);
    if (isUndoFailure(undone)) throw new Error(`The undo was refused: ${undone.kind}`);
    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect(await holding(v, "Jean Mergedonce")).toEqual([]);
  });

  it("a proposal given to another client by its deal alone, no enquiry on either", async () => {
    const v = await venueIn(pool, "erasure, a proposal moved between deals of no enquiry");
    const jean = await client(v, "Jean Noenquiry");
    const bram = await client(v, "Bram Noenquiry");
    const [from, to] = await Promise.all([jean, bram].map(async ({ personId }) => idOf((await done(v, "POST", "/opportunities",
      { venueId: v.venueId, title: "TEST ONLY an anniversary", primaryContactId: personId })).opportunity)));
    const proposalId = idOf(await done(v, "POST", "/proposals", { venueId: v.venueId, title: "Supper for Jean Noenquiry", opportunityId: from }));
    await done(v, "PATCH", `/proposals/${proposalId}`, { opportunityId: to });
    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect(await holding(v, "Jean Noenquiry")).toEqual([]);
  });

  it("a proposal that names no enquiry, given on from a deal that took one since", async () => {
    const v = await venueIn(pool, "erasure, a proposal older than its deal's enquiry");
    const jean = await client(v, "Jean Askedlater", "venue-enquiry");
    const bram = await client(v, "Bram Askedtoo", "venue-enquiry");
    const dealId = idOf((await done(v, "POST", "/opportunities", { venueId: v.venueId, title: "TEST ONLY a supper" })).opportunity);
    const proposalId = idOf(await done(v, "POST", "/proposals", { venueId: v.venueId, title: "Supper for Jean Askedlater", opportunityId: dealId }));
    await done(v, "PATCH", `/opportunities/${dealId}`, { sourceEnquiryId: jean.enquiryId });
    expect(await value(`SELECT row_to_json(r) AS value FROM (SELECT p.enquiry_id, d.primary_contact_id FROM proposals p
      JOIN opportunities d ON d.id = p.opportunity_id WHERE p.id = $1) r`, [proposalId])).toEqual({ enquiry_id: null, primary_contact_id: null });
    await done(v, "PATCH", `/proposals/${proposalId}`, { opportunityId: (await dealFrom(v, bram.enquiryId)).dealId });
    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect(await holding(v, "Jean Askedlater")).toEqual([]);
  });

  it("a proposal titled from a deal already given on, then given on itself", async () => {
    const v = await venueIn(pool, "erasure, a deal and then its proposal given on");
    const jean = await client(v, "Jean Twiceremoved", "venue-enquiry");
    const bram = await client(v, "Bram Between", "venue-enquiry");
    const carol = await client(v, "Carol Hasitlast", "venue-enquiry");
    const { dealId } = await dealFrom(v, jean.enquiryId);
    await done(v, "PATCH", `/opportunities/${dealId}`, { sourceEnquiryId: bram.enquiryId, primaryContactId: bram.personId });
    const proposalId = await proposalFrom(v, dealId);
    await done(v, "PATCH", `/proposals/${proposalId}`, { opportunityId: (await dealFrom(v, carol.enquiryId)).dealId });
    expect(await holding(v, "Jean Twiceremoved")).toContainEqual(expect.stringMatching(/^proposal /u));
    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect(await holding(v, "Jean Twiceremoved")).toEqual([]);
  });

  it.each(["enquiryId", "opportunityId"] as const)("a proposal given to another client by its %s: the first client's name leaves its title, its versions and its event", async (field) => {
    const v = await venueIn(pool, "erasure, a proposal given on");
    const jean = await client(v, "Jean Hadproposal", "venue-enquiry");
    const bram = await client(v, "Bram Hasproposal", "venue-enquiry");
    const from = field === "enquiryId" ? jean.enquiryId : (await dealFrom(v, jean.enquiryId)).dealId;
    const to = field === "enquiryId" ? bram.enquiryId : (await dealFrom(v, bram.enquiryId)).dealId;
    const proposalId = idOf(await done(v, "POST", "/proposals", { venueId: v.venueId, title: "Supper for Jean Hadproposal", [field]: from }));
    await done(v, "POST", `/proposals/${proposalId}/versions`, { schemaVersion: "venviewer.proposal-version.v1", title: "Supper for Jean Hadproposal",
      clientMessage: null, configurationId: null, layoutRevision: null, capacityNote: null, quote: null });
    await done(v, "PATCH", `/proposals/${proposalId}`, { [field]: to });

    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect(await holding(v, "Jean Hadproposal")).toEqual([]);
    expect(await value("SELECT enquiry_id AS value FROM proposals WHERE id = $1", [proposalId])).toBe(bram.enquiryId);
  });

  it.each([
    ["titled from the enquiry", "Jean Hadadate", undefined],
    ["titled from a name of one word", "Jeannetta", undefined],
    ["with a title staff typed", "Jean Hadadate", "Jean Hadadate's silver wedding"],
  ])("a date %s, moved to another event: the name leaves the event it was first pencilled on", async (_how, name, title) => {
    const v = await venueIn(pool, "erasure, a date moved on");
    const jean = await client(v, name);
    const { bookingId, eventId } = await holdFor(v, jean.enquiryId, title);
    expect(await holding(v, name)).toContainEqual(expect.stringMatching(/^event /u));
    await done(v, "PATCH", `/bookings/${bookingId}`, { eventId: await eventIn(pool, v.venueId, "TEST ONLY where the date went") });
    await done(v, "POST", `/bookings/${bookingId}/transition`, { toState: "released" });

    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect((await holding(v, name)).filter((place) => place.startsWith("event "))).toEqual([]);
    expect(await names(eventId)).not.toBeNull();
  });

  it("a date moved out of an event that keeps no record of whom it was made for: the move is what the erasure finds it by", async () => {
    const v = await venueIn(pool, "erasure, a date moved out of an older event");
    const jean = await client(v, "Jean Oldevent");
    const { bookingId, eventId } = await holdFor(v, jean.enquiryId);
    await pool.query("UPDATE events SET made_for_kind = NULL, made_for_id = NULL WHERE id = $1", [eventId]);
    await done(v, "PATCH", `/bookings/${bookingId}`, { eventId: await eventIn(pool, v.venueId, "TEST ONLY where the date went") });
    await done(v, "POST", `/bookings/${bookingId}/transition`, { toState: "released" });
    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect(await holding(v, "Jean Oldevent")).toEqual([]);
  });

  it("a confirmed booking of no client, in the event a date of theirs was first pencilled on, may be theirs and keeps them, until it names its client", async () => {
    const v = await venueIn(pool, "erasure, a booking left in the event a date was moved out of");
    const jean = await client(v, "Jean Movedout");
    const bram = await client(v, "Bram Staysin");
    const { bookingId, eventId } = await holdFor(v, jean.enquiryId);
    await done(v, "PATCH", `/bookings/${bookingId}`, { eventId: await eventIn(pool, v.venueId, "TEST ONLY where the date went") });
    await done(v, "POST", `/bookings/${bookingId}/transition`, { toState: "released" });
    const left = idOf((await pool.query(`INSERT INTO bookings (venue_id, space_id, event_id, kind, status, title, starts_at, ends_at)
      VALUES ($1, $2, $3, 'ink', 'active', 'TEST ONLY a supper', now() + interval '600 days', now() + interval '600 days 4 hours') RETURNING id`,
    [v.venueId, v.rooms.hall, eventId])).rows[0]);
    expect(await erase(v, jean.personId)).toEqual({ ok: false, refusal: "has_booking" });
    await pool.query("UPDATE bookings SET enquiry_id = $2 WHERE id = $1", [left, bram.enquiryId]);
    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect((await holding(v, "Jean Movedout")).filter((place) => place.startsWith("event "))).toEqual([]);
  });

  it("an edit of an enquiry's name reaches the event its date was first pencilled on, and leaves a name staff typed", async () => {
    const v = await venueIn(pool, "an enquiry renamed after its date");
    const named = await client(v, "Jean Mispelt");
    const typed = await client(v, "Jean Mispelt");
    const onIt = await holdFor(v, named.enquiryId);
    const ownWords = await holdFor(v, typed.enquiryId, "TEST ONLY the ruby wedding");
    await pool.query("UPDATE users SET platform_role = 'admin' WHERE id = $1", [v.admin.id]);
    for (const { enquiryId } of [named, typed]) {
      const response = await server.inject({ method: "PATCH", url: `/enquiries/${enquiryId}`, payload: { name: "Jean Misspelt" },
        headers: { authorization: `Bearer ${JSON.stringify({ ...v.admin, platformRole: "admin", email: `${v.admin.id}@given-on.invalid` })}` } });
      expect(response.statusCode, response.body).toBe(200);
    }
    expect(await names(onIt.eventId)).toEqual({ name: "Jean Misspelt — Wedding", client_name: "Jean Misspelt" });
    expect(await names(ownWords.eventId)).toEqual({ name: "TEST ONLY the ruby wedding", client_name: "Jean Misspelt" });
  });

  it("what was given on is the other client's: it neither keeps the first client nor counts as contact with them, and only the name leaves it", async () => {
    const v = await venueIn(pool, "erasure, what the next client does");
    const jean = await client(v, "Jean Longgone", "venue-enquiry");
    const bram = await client(v, "Bram Busynow", "venue-enquiry");
    const { dealId, eventId } = await dealFrom(v, jean.enquiryId);
    await done(v, "PATCH", `/opportunities/${dealId}`, { sourceEnquiryId: bram.enquiryId, primaryContactId: bram.personId });
    const longAgo = new Date("2020-03-04T12:00:00.000Z");
    await pool.query("UPDATE contacts SET created_at = $2, updated_at = $2, last_contact_at = $2 WHERE id = $1", [jean.personId, longAgo]);
    await pool.query("UPDATE enquiries SET created_at = $2, updated_at = $2 WHERE id = $1", [jean.enquiryId, longAgo]);
    // The next client's own work on it since: a proposal, and a confirmed date in its event.
    const proposalId = await proposalFrom(v, dealId);
    await pool.query(`INSERT INTO bookings (venue_id, space_id, event_id, enquiry_id, kind, status, title, starts_at, ends_at)
      VALUES ($1, $2, $3, $4, 'ink', 'active', 'Bram Busynow, beside Jean Longgone', now() + interval '500 days', now() + interval '500 days 4 hours')`,
    [v.venueId, v.rooms.hall, eventId, bram.enquiryId]);

    const found = await withPerson(v, jean.personId, async (tx, records) => ({ last: await lastInTouch(tx, records), records }));
    expect(found.last).toEqual(longAgo);
    expect(found.records.nearby).toMatchObject({ dealIds: [dealId], proposalIds: [proposalId], eventIds: [eventId] });
    expect({ deals: found.records.dealIds, guarded: found.records.guardEventIds }).toEqual({ deals: [], guarded: [] });
    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect(await holding(v, "Jean Longgone")).toEqual([]);
    expect(await holding(v, "Bram Busynow")).toContain("booking Bram Busynow, beside Erased");
  });

  it("a name another client here also goes by stays, as everywhere", async () => {
    const v = await venueIn(pool, "erasure, two clients of one name");
    const first = await client(v, "Jean Samename", "venue-enquiry");
    const second = await client(v, "Jean Samename", "venue-enquiry");
    const { dealId } = await dealFrom(v, first.enquiryId);
    await done(v, "PATCH", `/opportunities/${dealId}`, { sourceEnquiryId: second.enquiryId, primaryContactId: second.personId });
    expect(await erase(v, first.personId)).toMatchObject({ ok: true });
    expect(await value("SELECT title AS value FROM opportunities WHERE id = $1", [dealId])).toMatch(/Jean Samename$/u);
  });

  it("a record given back is the client's own again", async () => {
    const v = await venueIn(pool, "erasure, a deal given back");
    const jean = await client(v, "Jean Backagain", "venue-enquiry");
    const bram = await client(v, "Bram Hadittoo", "venue-enquiry");
    const { dealId } = await dealFrom(v, jean.enquiryId);
    await done(v, "PATCH", `/opportunities/${dealId}`, { sourceEnquiryId: bram.enquiryId, primaryContactId: bram.personId });
    await done(v, "PATCH", `/opportunities/${dealId}`, { sourceEnquiryId: jean.enquiryId, primaryContactId: jean.personId });
    const records = await withPerson(v, jean.personId, (_tx, found) => Promise.resolve(found));
    expect({ own: records.dealIds, near: records.nearby.dealIds }).toEqual({ own: [dealId], near: [] });
  });

  it("what is kept of it is ids alone, once for each time a record changes hands, and nothing for an edit that gives nothing on", async () => {
    const v = await venueIn(pool, "what giving a record on keeps");
    const jean = await client(v, "Jean Idsonly", "venue-enquiry");
    const bram = await client(v, "Bram Idsonly", "venue-enquiry");
    const { dealId } = await dealFrom(v, jean.enquiryId);
    const proposalId = await proposalFrom(v, dealId);
    const { bookingId } = await holdFor(v, jean.enquiryId);
    await done(v, "PATCH", `/opportunities/${dealId}`, { title: "TEST ONLY retitled", sourceEnquiryId: jean.enquiryId, primaryContactId: jean.personId });
    await done(v, "PATCH", `/proposals/${proposalId}`, { title: "TEST ONLY retitled" });
    await done(v, "PATCH", `/bookings/${bookingId}`, { title: "TEST ONLY retitled" });
    expect(await givenOn(v)).toBe(0);
    // A person of another venue is refused, and the refusal keeps nothing.
    const away = await client(await venueIn(pool, "another venue"), "Jean Elsewhere");
    expect((await ask(v, "PATCH", `/opportunities/${dealId}`, { primaryContactId: away.personId })).statusCode).toBeGreaterThanOrEqual(400);
    expect(await givenOn(v)).toBe(0);

    await done(v, "PATCH", `/opportunities/${dealId}`, { sourceEnquiryId: bram.enquiryId, primaryContactId: bram.personId });
    const [kept] = (await pool.query(`SELECT actor_user_id, target_type, target_id, metadata FROM general_audit_log
      WHERE action = 'record.given_on' AND metadata->>'venueId' = $1`, [v.venueId])).rows;
    expect(kept).toEqual({ actor_user_id: v.admin.id, target_type: "opportunity", target_id: dealId,
      metadata: { venueId: v.venueId, fromEnquiryId: jean.enquiryId, fromDealId: null, fromContactIds: [jean.personId] } });
    expect(await givenOn(v)).toBe(1);
  });

  it.each([
    ["a deal given on", false], ["a proposal made from the title of a deal already given on,", true],
  ])("%s while the erasure waits answers RETRY, and the retry leaves the name nowhere", async (_what, givenBefore) => {
    const v = await venueIn(pool, "erasure, a deal given on meanwhile");
    const jean = await client(v, "Jean Meantime", "venue-enquiry");
    const bram = await client(v, "Bram Meantime", "venue-enquiry");
    const { dealId } = await dealFrom(v, jean.enquiryId);
    const give = () => done(v, "PATCH", `/opportunities/${dealId}`, { sourceEnquiryId: bram.enquiryId, primaryContactId: bram.personId });
    if (givenBefore) await give();
    // A viewing she called off, which the erasure locks before her enquiry.
    const viewing = idOf((await pool.query(`INSERT INTO bookings (venue_id, space_id, enquiry_id, kind, status, title, starts_at, ends_at)
      VALUES ($1, $2, $3, 'viewing', 'released', 'TEST ONLY a look round', now(), now() + interval '1 hour') RETURNING id`,
    [v.venueId, v.rooms.hall, jean.enquiryId])).rows[0]);
    const holder = await pool.connect();
    let settled: unknown;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM bookings WHERE id = $1 FOR UPDATE", [viewing]);
      const erasing = erase(v, jean.personId).catch((error: unknown) => error);
      for (let attempt = 0; ; attempt += 1) {
        if (await value(`SELECT count(*)::int AS value FROM pg_stat_activity WHERE datname = current_database()
          AND application_name = 'erasure_given_on' AND wait_event_type = 'Lock'`, []) !== 0) break;
        if (attempt > 200) throw new Error("The erasure never waited");
        await new Promise((resolve) => { setTimeout(resolve, 50); });
      }
      await (givenBefore ? proposalFrom(v, dealId) : give());
      await holder.query("COMMIT");
      settled = await erasing;
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    expect(settled).toBeInstanceOf(ErasureMovedOn);
    expect(await erase(v, jean.personId)).toMatchObject({ ok: true });
    expect(await holding(v, "Jean Meantime")).toEqual([]);
  });
});
