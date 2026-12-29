import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool, PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { defaultEventPhaseInputs, OPEN_OPPORTUNITY_STAGES } from "@omnitwin/types";
import { readSpineInvariant, type SpineInvariant } from "../services/event-spine-invariant.js";
import { sqlStateOf } from "../utils/sql-state.js";
import {
  deal as dealIn,
  enquiry as enquiryIn,
  event as eventIn,
  insertReview,
  openSpineDatabase,
  openSpineDatabaseBefore,
  platformTarget,
  proposal as proposalIn,
  venue as venueIn,
  type SpineDatabase,
  type SpineDatabaseBefore,
} from "./helpers/event-spine-fixtures.js";

// ---------------------------------------------------------------------------
// The spine's join of old records (spine_join_old_records, in migration
// *_event_spine_links), run by the real migrator over a database written
// before it. A proposal, deal or enquiry that has no event joins the one event
// a path reaches: its enquiry's held dates, its floor plan's link, its deal or
// enquiry, its deposit request. One that paths place in more than one event,
// or two paths in different events, goes on the list of joins to check. One
// that must have an event and that no path reaches gets an event of its own.
// Nothing is matched by name, email, title or date. An enquiry is carried onto
// any event its deal or proposal is given. Run again, it changes nothing, and
// a listed record stays untouched even once a path reaches it.
//
// The cases, by letter. Venue `mixed` holds every one; venue `clean` only A,
// B, F, I and the second K, so nothing in it is in doubt.
//  A  a worked enquiry, no held date, with one open deal and one sent proposal for that deal
//  B  an enquiry with two holds in one event, its deal and its proposal
//  C  an enquiry whose holds sit in two live events, with an open deal and a sent proposal
//  D  an unworked, submitted enquiry
//  E  a turned-down enquiry that had a reply
//  F  an enquiry with no held date whose plan is linked to one live event (and to a deleted one)
//  G  an enquiry with a hold in X whose plan is linked to Y
//  H  one worked enquiry with two open deals and one lost deal
//  I  an open deal with no enquiry; a lost deal with no enquiry
//  J  proposals from a plan alone: a draft (its plan linked to one event); a sent one whose plan is
//     linked to one event; to two; to none; and two declined ones, whose plans reach one event and two
//  K  an accepted proposal whose deposit request in force names Z while its deal's event is W;
//     one whose deposit request names no event (a withdrawn one of it names Z); and one whose
//     deposit request names an event since deleted
//  L  an access request (event_type 'venue-access') with a reply; the same type ending in a tab;
//     a pricing request whose type is padded with spaces, with a reply
//  M  an enquiry named only by an email address, worked; one whose name is blank; and one whose
//     event_type is 100 characters long
//  N  three event_binding_reviews rows, one of each reason, whose detail text holds a booking's title
//  O  a withdrawn enquiry with a sent proposal and no path to any event
//  P  a turned-down enquiry with a lost deal, which a writer later gives an event
//  R  a withdrawn enquiry with two sent proposals, one whose plan reaches one event and one that
//     reaches nothing, written in both orders
//  S  one record for each path no case above takes: an accepted proposal with no deal, enquiry or
//     plan whose deposit request in force names a live event; a sent proposal for H's second open
//     deal; submitted enquiries worked only by a viewing, by a quote, or by a live hold in a deleted
//     event; an archived proposal with an agreement; a withdrawn enquiry with a qualified deal; an
//     open deal whose enquiry is another venue's; a submitted enquiry whose only booking, in a live
//     event, is deleted
//  T  a submitted, unworked enquiry whose own floor plan is linked to two live events
//
// A second case counts what a proposal with no event reaches (its deal's event, its deposit request
// in force, its floor plan's one live event, or every one when it must have an event) before
// anything makes an event, each record in a venue of its own so the count is read for it alone:
// an open enquiry joins what its proposal reaches, a deal what its own proposals reach, and a
// proposal whose floor plan disagrees with its deal's, its enquiry's or its request's event is
// listed. Near neighbours (a deleted proposal, a plan linked only to a deleted event or to another
// venue's, a proposal already joined, one that need not have an event) count for nothing.
//
// Those groups are then written whole, reversed in time, and in two parts with a run between: every
// copy compared ends as written, and no run leaves anything silently (silentIn): no proposal and its
// deal on two events by the join's writing, no record with no event that nothing accounts for.
//
// Rings of enquiries that wait on each other's deals are written in every order of age, each with its
// outcome, and the cuts in two parts that end otherwise than the ring written whole are written again. And a deal, or a proposal, that would put a
// proposal and its deal on two events is listed instead, whenever its records were written.
//
// Three more shapes whose outcome turns on their records' ages are written in the orders their cases name, each
// with its outcome: an enquiry that waits on an enquiry a last round lists (alone, and beside another venue's
// records settled by the same runs), a closed enquiry's two open deals, and the occasion of an event made for an
// enquiry that names none. One more is a chain in which an event is made for an enquiry that waits on a closed
// enquiry's deal, though one more round would have joined it. And a seeded sample of shapes, each written three
// times into one database, is checked for three things: the runs add no disagreeing link, every record the rules
// still owe an event is accounted for, and the copies of a shape, settled together, end the same. Nobody drew its
// shapes, but nine of its twenty-nine seeds were picked so that the checks fire.
//
// The same cases then show the undo (spine_undo_joins): after a person moves
// one joined record and links a floor plan to one event the join made, the
// undo puts every other link, event and phase back as it was before the
// migration, row for row, keeps those two with their joins, and the join run
// again lands where it did.
//
// A second block runs the join beside a writer on another connection: a row
// the writer holds is left for the next run, never waited for; a writer's
// uncommitted open deal on the same event is waited for 100 ms at most, and
// the event is held only as a key share, so a writer taking it FOR NO KEY
// UPDATE never waits and one taking it FOR UPDATE is never half of a
// deadlock; and while a writer holds the event an enquiry's held dates sit in,
// or the event its sent proposal's floor plan reaches, nothing is made for the
// enquiry or its deal. A third runs the undo beside a
// writer: a record or an event the writer holds is left to the undo's next
// run, never waited for; and a made event a person renamed, or one of whose
// phases was edited or given a time, stays with its record's link. A fourth runs the migration while another
// connection holds proposals: it waits in its first lock, holding none of its
// other tables, gives up after its own five seconds, leaves nothing behind,
// and runs once the table is free.
//
// The suites run on throwaway databases of their own (openSpineDatabaseBefore,
// a fresh one for each case of the first block, and openSpineDatabase); the
// shared platform database is only the door to the cluster.
// ---------------------------------------------------------------------------

const target = platformTarget();

type Row = Record<string, unknown>;
type LinkedTable = "enquiries" | "opportunities" | "proposals";
type Question = readonly [kind: string, subjectId: string, reason: string];

interface Place { readonly venueId: string; readonly room: string }

/** The count of records without their event (readSpineInvariant) where nothing is owed. */
const allZero: SpineInvariant = {
  proposalsWithoutEvent: 0, agreementsWithoutEvent: 0, depositRequestsWithoutEvent: 0, openDealsWithoutEvent: 0,
  workedEnquiriesWithoutEvent: 0, eventsWithTwoOpenDeals: 0, disagreeingLinks: 0, linksToClosedEvents: 0, eventDealPointersInUse: 0,
};

describe.skipIf(target === undefined)("the spine: the join of old records", () => {
  let before: SpineDatabaseBefore | undefined;
  let legacy: Pool;

  // Each case runs the migration once, so each has a database written before it.
  beforeEach(async () => {
    before = await openSpineDatabaseBefore("links_migration");
    legacy = before.pool;
  }, 180_000);
  afterEach(async () => {
    const done = before;
    before = undefined;
    await done?.close();
  });

  const q = (text: string, values: readonly unknown[] = []) => legacy.query<Row>(text, [...values]);

  async function id(text: string, values: readonly unknown[]): Promise<string> {
    const [row] = (await legacy.query<{ id: string }>(text, [...values])).rows;
    if (row === undefined) throw new Error("The fixture wrote no row");
    return row.id;
  }

  // Rows are written a minute apart in the order they are made, so "oldest first" is fixed;
  // each held date is on a day of its own.
  let clock = Date.parse("2026-01-05T09:00:00.000Z");
  const written = (): string => { clock += 60_000; return new Date(clock).toISOString(); };
  let day = 0;
  const nextDay = (): readonly [string, string] => {
    day += 1;
    const start = Date.parse("2031-03-01T18:00:00.000Z") + day * 86_400_000;
    return [new Date(start).toISOString(), new Date(start + 4 * 3_600_000).toISOString()];
  };

  // -- Rows, written with plain SQL against the schema before the spine -----

  async function place(label: string): Promise<Place> {
    const venueId = randomUUID(), room = randomUUID();
    await q("INSERT INTO venues (id, name, slug, address) VALUES ($1, $2, $3, 'Disposable fixture')",
      [venueId, `TEST ONLY ${label}`, `spine-join-${venueId}`]);
    await q(`INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline, sort_order)
      VALUES ($1, $2, 'Grand Hall', $3, 20, 10, 6, '[]'::jsonb, 0)`, [room, venueId, `room-${room}`]);
    return { venueId, room };
  }

  const event = (p: Place, name: string, deleted = false): Promise<string> =>
    id("INSERT INTO events (venue_id, name, status, deleted_at) VALUES ($1, $2, 'draft', CASE WHEN $3 THEN now() END) RETURNING id",
      [p.venueId, name, deleted]);

  interface EnquiryInput {
    readonly name?: string;
    readonly state?: string;
    readonly eventType?: string | null;
    readonly replied?: boolean;
    readonly plan?: string;
  }

  /** An enquiry; a reply, when given, is recorded the moment it was written. */
  async function enquiry(p: Place, input: EnquiryInput = {}): Promise<string> {
    const enquiryId = randomUUID();
    return id(`INSERT INTO enquiries (id, venue_id, space_id, state, name, email, event_type, configuration_id, created_at,
        first_response_at, first_response_channel, first_response_recorded_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
        CASE WHEN $10 THEN $9::timestamptz END, CASE WHEN $10 THEN 'email' END, CASE WHEN $10 THEN $9::timestamptz END)
      RETURNING id`, [enquiryId, p.venueId, p.room, input.state ?? "under_review", input.name ?? "Fixture enquirer",
      `${enquiryId}@legacy.invalid`, input.eventType === undefined ? "wedding" : input.eventType, input.plan ?? null,
      written(), input.replied ?? false]);
  }

  interface BookingInput { readonly kind?: "hold" | "viewing"; readonly deleted?: boolean }

  /** A live hold for an enquiry, in the event it already sits in (0090's rule); or, when told, a
   *  viewing (which has no event), or a deleted booking. */
  async function hold(p: Place, enquiryId: string, eventId: string | null, input: BookingInput = {}): Promise<string> {
    const [startsAt, endsAt] = nextDay();
    return id(`INSERT INTO bookings (venue_id, space_id, event_id, enquiry_id, kind, status, title, starts_at, ends_at, created_at,
        deleted_at)
      VALUES ($1, $2, $3, $4, $5, 'active', 'Held date', $6, $7, $8, CASE WHEN $9 THEN $8::timestamptz END) RETURNING id`,
    [p.venueId, p.room, eventId, enquiryId, input.kind ?? "hold", startsAt, endsAt, written(), input.deleted ?? false]);
  }

  interface DealInput { readonly title?: string; readonly stage?: string; readonly enquiryId?: string }

  const deal = (p: Place, input: DealInput = {}): Promise<string> => {
    const stage = input.stage ?? "new";
    return id(`INSERT INTO opportunities (venue_id, title, stage, source_enquiry_id, created_at, closed_at)
      VALUES ($1, $2, $3, $4, $5, CASE WHEN $6 THEN $5::timestamptz END) RETURNING id`,
    [p.venueId, input.title ?? "Fixture deal", stage, input.enquiryId ?? null, written(), ["won", "lost", "archived"].includes(stage)]);
  };

  interface ProposalInput {
    readonly status?: string;
    readonly dealId?: string;
    readonly enquiryId?: string;
    readonly plan?: string;
    readonly title?: string;
    readonly deleted?: boolean;
  }

  /** A proposal; one that was sent carries the moment it was sent, as its CHECK asks. */
  const proposal = (p: Place, input: ProposalInput = {}): Promise<string> => {
    const status = input.status ?? "sent";
    const sent = ["sent", "changes_requested", "accepted", "declined", "expired"].includes(status);
    return id(`INSERT INTO proposals (venue_id, title, status, sent_at, opportunity_id, enquiry_id, configuration_id, created_at,
        deleted_at)
      VALUES ($1, $2, $3, CASE WHEN $8 THEN $7::timestamptz END, $4, $5, $6, $7, CASE WHEN $9 THEN $7::timestamptz END)
      RETURNING id`,
    [p.venueId, input.title ?? "Fixture proposal", status, input.dealId ?? null, input.enquiryId ?? null, input.plan ?? null,
      written(), sent, input.deleted ?? false]);
  };

  /** An agreement (a contract version) on a proposal. */
  const agreement = (proposalId: string): Promise<string> =>
    id(`INSERT INTO proposal_contract_versions
        (venue_id, proposal_id, version, proposal_version, proposal_version_hash, document, document_hash)
      SELECT p.venue_id, p.id, 1, 1, repeat('a', 64), '{}'::jsonb, repeat('b', 64) FROM proposals p WHERE p.id = $1
      RETURNING id`, [proposalId]);

  /** A quote written for an enquiry. */
  const quote = (p: Place, enquiryId: string): Promise<string> =>
    id("INSERT INTO quotes (venue_id, enquiry_id, name) VALUES ($1, $2, 'Fixture quote') RETURNING id", [p.venueId, enquiryId]);

  /** A floor plan, and its link to an event. */
  const plan = (p: Place): Promise<string> =>
    id("INSERT INTO configurations (space_id, venue_id, name, layout_style) VALUES ($1, $2, 'Fixture plan', 'dinner-rounds') RETURNING id",
      [p.room, p.venueId]);
  const linkPlan = async (eventId: string, planId: string): Promise<void> => {
    await q("INSERT INTO event_configuration_links (event_id, configuration_id, link_type) VALUES ($1, $2, 'source_configuration')",
      [eventId, planId]);
  };

  /** A deposit request on a proposal, naming an event or none; a withdrawn one is not in force. */
  const depositRequest = (p: Place, proposalId: string, eventId: string | null, withdrawn = false): Promise<string> =>
    id(`INSERT INTO proposal_deposit_requests (venue_id, proposal_id, event_id, proposal_version, proposal_version_hash, basis,
        quote_total_minor, amount_minor, currency, cancelled_at)
      VALUES ($1, $2, $3, 1, $4, 'amount', 100000, 25000, 'GBP', CASE WHEN $5 THEN now() END) RETURNING id`,
    [p.venueId, proposalId, eventId, "a".repeat(64), withdrawn]);

  // -- The cases -------------------------------------------------------------

  async function caseA(p: Place) {
    const enquiryId = await enquiry(p);
    const dealId = await deal(p, { stage: "qualified", enquiryId });
    return { enquiry: enquiryId, deal: dealId, proposal: await proposal(p, { status: "sent", dealId }) };
  }

  async function caseB(p: Place) {
    const eventId = await event(p, "Burns supper");
    const enquiryId = await enquiry(p);
    await hold(p, enquiryId, eventId);
    await hold(p, enquiryId, eventId);
    const dealId = await deal(p, { stage: "negotiation", enquiryId });
    return { event: eventId, enquiry: enquiryId, deal: dealId,
      proposal: await proposal(p, { status: "changes_requested", dealId, enquiryId }) };
  }

  async function caseC(p: Place) {
    const first = await event(p, "Mair, first date"), second = await event(p, "Mair, second date");
    const enquiryId = await enquiry(p);
    await hold(p, enquiryId, first);
    await hold(p, enquiryId, second);
    const dealId = await deal(p, { stage: "proposal_sent", enquiryId });
    return { second, enquiry: enquiryId, deal: dealId, proposal: await proposal(p, { status: "sent", dealId, enquiryId }) };
  }

  async function caseF(p: Place) {
    const eventId = await event(p, "Lennox dinner");
    const planId = await plan(p);
    await linkPlan(eventId, planId);
    await linkPlan(await event(p, "Lennox, deleted", true), planId);
    return { event: eventId, enquiry: await enquiry(p, { state: "submitted", plan: planId }) };
  }

  async function caseG(p: Place) {
    const x = await event(p, "Where the hold is"), y = await event(p, "Where the plan is");
    const planId = await plan(p);
    await linkPlan(y, planId);
    const enquiryId = await enquiry(p, { plan: planId });
    await hold(p, enquiryId, x);
    return { x, enquiry: enquiryId };
  }

  async function caseH(p: Place) {
    const enquiryId = await enquiry(p);
    const first = await deal(p, { stage: "new", enquiryId });
    const lost = await deal(p, { stage: "lost", enquiryId });
    const second = await deal(p, { stage: "qualified", enquiryId });
    return { enquiry: enquiryId, first, lost, second };
  }

  async function caseI(p: Place) {
    return { open: await deal(p, { title: "Chamber dinner", stage: "proposal_sent" }), lost: await deal(p, { title: "Spring ball", stage: "lost" }) };
  }

  async function caseJ(p: Place) {
    const eventId = await event(p, "The plan's one event");
    const onePlan = await plan(p), twoPlan = await plan(p), barePlan = await plan(p);
    await linkPlan(eventId, onePlan);
    await linkPlan(await event(p, "First of two"), twoPlan);
    await linkPlan(await event(p, "Second of two"), twoPlan);
    return {
      event: eventId,
      draft: await proposal(p, { status: "draft", plan: onePlan }),
      oneLink: await proposal(p, { status: "sent", plan: onePlan }),
      twoLinks: await proposal(p, { status: "sent", plan: twoPlan }),
      noLink: await proposal(p, { status: "sent", plan: barePlan }),
      declinedOne: await proposal(p, { status: "declined", plan: onePlan }),
      declinedTwo: await proposal(p, { status: "declined", plan: twoPlan }),
    };
  }

  async function caseK(p: Place, withDisagreement: boolean) {
    const w = await event(p, "W"), z = await event(p, "Z");
    const enquiryId = await enquiry(p);
    await hold(p, enquiryId, w);
    const dealId = await deal(p, { stage: "won", enquiryId });
    let disagrees: string | null = null, deadRequest: string | null = null;
    if (withDisagreement) {
      disagrees = await proposal(p, { status: "accepted", dealId });
      await depositRequest(p, disagrees, z);
      deadRequest = await proposal(p, { status: "accepted", dealId });
      await depositRequest(p, deadRequest, await event(p, "Since deleted", true));
    }
    const agrees = await proposal(p, { status: "accepted", dealId });
    const emptyRequest = await depositRequest(p, agrees, null);
    await depositRequest(p, agrees, z, true);
    return { w, disagrees, deadRequest, agrees, emptyRequest };
  }

  async function caseL(p: Place) {
    return {
      enquiry: await enquiry(p, { eventType: "venue-access", replied: true }),
      tabbed: await enquiry(p, { eventType: "venue-access\t", replied: true }),
      nonBreaking: await enquiry(p, { eventType: `${String.fromCodePoint(0xa0)}venue-access`, replied: true }),
      padded: await enquiry(p, { eventType: " venue-enquiry ", replied: true }),
    };
  }

  /** A withdrawn enquiry with two sent proposals and no deal: one reaches nothing, the other's plan
   *  is linked to one live event. Written in either order, all three end on that event. */
  async function caseR(p: Place, planFirst: boolean) {
    const y = await event(p, "Where the plan is");
    const planId = await plan(p);
    await linkPlan(y, planId);
    const enquiryId = await enquiry(p, { state: "withdrawn" });
    const linked = async () => proposal(p, { status: "sent", enquiryId, plan: planId });
    const bare = async () => proposal(p, { status: "sent", enquiryId });
    const first = planFirst ? await linked() : await bare();
    const second = planFirst ? await bare() : await linked();
    return { y, enquiry: enquiryId, withPlan: planFirst ? first : second, withoutPlan: planFirst ? second : first };
  }

  async function caseO(p: Place) {
    const enquiryId = await enquiry(p, { name: "Ross", state: "withdrawn" });
    return { enquiry: enquiryId, proposal: await proposal(p, { status: "sent", enquiryId, title: "Ross lunch" }) };
  }

  async function caseP(p: Place) {
    const enquiryId = await enquiry(p, { state: "rejected" });
    return { enquiry: enquiryId, deal: await deal(p, { stage: "lost", enquiryId }) };
  }

  async function caseM(p: Place) {
    return {
      address: await enquiry(p, { name: "jo.bloggs@legacy.invalid", replied: true }),
      blank: await enquiry(p, { name: "   ", replied: true }),
      longType: await enquiry(p, { name: "Kerr", eventType: "Dinner dance ".repeat(8).slice(0, 100), replied: true }),
    };
  }

  async function caseN(p: Place): Promise<void> {
    const eventId = await event(p, "Gordon–Hay ceremony");
    const [startsAt, endsAt] = nextDay();
    const bookingId = await id(`INSERT INTO bookings (venue_id, space_id, event_id, kind, status, title, starts_at, ends_at)
      VALUES ($1, $2, $3, 'prospect', 'active', 'Gordon–Hay ceremony', $4, $5) RETURNING id`, [p.venueId, p.room, eventId, startsAt, endsAt]);
    await q(`INSERT INTO event_binding_reviews (venue_id, event_id, booking_id, reason, detail, previous_status) VALUES
      ($1, $2, $3, 'enquiry_events_differ', 'Joined its enquiry''s event "Gordon–Hay ceremony".', NULL),
      ($1, $2, $3, 'possibly_same_event', 'Given a new event. "Gordon–Hay ceremony" is near the same time.', NULL),
      ($1, $2, NULL, 'event_status_derived', 'The status of "Gordon–Hay ceremony" now follows its bookings: confirmed became draft.', 'confirmed')`,
    [p.venueId, eventId, bookingId]);
  }

  /** One record for each path no case above takes (S, in the list above). */
  async function caseS(p: Place, secondOpenDeal: string, anotherVenuesEnquiry: string) {
    const requestEvent = await event(p, "Named by a request");
    const byRequest = await proposal(p, { status: "accepted" });
    await depositRequest(p, byRequest, requestEvent);
    const onSecondDeal = await proposal(p, { status: "sent", dealId: secondOpenDeal });
    const byViewing = await enquiry(p, { state: "submitted" });
    await hold(p, byViewing, null, { kind: "viewing" });
    const byQuote = await enquiry(p, { state: "submitted" });
    await quote(p, byQuote);
    const gone = await event(p, "Held, since deleted", true);
    const byHoldInDeletedEvent = await enquiry(p, { state: "submitted" });
    await hold(p, byHoldInDeletedEvent, gone);
    const agreed = await proposal(p, { status: "archived" });
    await agreement(agreed);
    const withdrawn = await enquiry(p, { name: "Gray", state: "withdrawn" });
    const withdrawnDeal = await deal(p, { stage: "qualified", enquiryId: withdrawn });
    const foreignDeal = await deal(p, { title: "Guild lunch", stage: "qualified", enquiryId: anotherVenuesEnquiry });
    const deletedBooking = await enquiry(p, { state: "submitted" });
    await hold(p, deletedBooking, await event(p, "Where a deleted booking was"), { deleted: true });
    return { requestEvent, byRequest, onSecondDeal, byViewing, byQuote, byHoldInDeletedEvent, gone, agreed, withdrawn,
      withdrawnDeal, foreignDeal, deletedBooking };
  }

  /** A submitted, unworked enquiry whose own floor plan is linked to two live events (T). */
  async function caseT(p: Place) {
    const first = await event(p, "First of the plan's two"), second = await event(p, "Second of the plan's two");
    const planId = await plan(p);
    await linkPlan(first, planId);
    await linkPlan(second, planId);
    return { first, second, enquiry: await enquiry(p, { state: "submitted", plan: planId }) };
  }

  // -- Reading what the join did ---------------------------------------------

  async function eventOf(table: LinkedTable, recordId: string): Promise<string | null> {
    const [row] = (await legacy.query<{ event_id: string | null }>(`SELECT event_id FROM ${table} WHERE id = $1`, [recordId])).rows;
    if (row === undefined) throw new Error(`No ${table} row ${recordId}`);
    return row.event_id;
  }

  async function eventRow(eventId: string | null): Promise<Row> {
    if (eventId === null) throw new Error("The record has no event");
    const [row] = (await q("SELECT * FROM events WHERE id = $1", [eventId])).rows;
    if (row === undefined) throw new Error(`No event ${eventId}`);
    return row;
  }

  async function count(text: string, values: readonly unknown[] = []): Promise<number> {
    const [row] = (await legacy.query<{ count: number }>(text, [...values])).rows;
    if (row === undefined) throw new Error("No count");
    return row.count;
  }

  const phaseCount = (eventId: string | null): Promise<number> =>
    count("SELECT count(*)::int AS count FROM event_phases WHERE event_id = $1", [eventId]);

  interface PhaseRead { readonly template_key: string | null; readonly name: string; readonly sort_order: number; readonly duration_minutes: number }

  /** An event's phases as key, name, order and minutes, in order. */
  const phasesOf = async (eventId: string | null): Promise<PhaseRead[]> =>
    (await legacy.query<PhaseRead>(
      "SELECT template_key, name, sort_order, duration_minutes FROM event_phases WHERE event_id = $1 ORDER BY sort_order",
      [eventId],
    )).rows;

  /** The eight phases the join gives every event it makes, whatever its occasion: a new wedding's, as the API gives them (defaultEventPhaseInputs). */
  const DEFAULT_PHASES: readonly PhaseRead[] = defaultEventPhaseInputs("wedding").map((phase, index) => ({
    template_key: phase.templateKey ?? null, name: phase.name, sort_order: index, duration_minutes: phase.durationMinutes,
  }));

  const depositEvent = async (requestId: string): Promise<string | null> =>
    (await legacy.query<{ event_id: string | null }>("SELECT event_id FROM proposal_deposit_requests WHERE id = $1", [requestId])).rows[0]?.event_id ?? null;

  const sorted = (rows: readonly Question[]): Question[] =>
    [...rows].sort((x, y) => (x.join(" ") < y.join(" ") ? -1 : x.join(" ") > y.join(" ") ? 1 : 0));

  /** The open questions the join wrote for a venue (copies of October's list stand apart). */
  async function openReviews(venueId: string): Promise<Question[]> {
    const rows = (await legacy.query<{ subject_kind: string; subject_id: string; reason: string }>(`SELECT subject_kind, subject_id, reason
      FROM event_link_reviews WHERE venue_id = $1 AND resolved_at IS NULL AND binding_review_id IS NULL`, [venueId])).rows;
    return sorted(rows.map((row) => [row.subject_kind, row.subject_id, row.reason] as const));
  }

  const copiedReviewCount = (venueId: string): Promise<number> =>
    count("SELECT count(*)::int AS count FROM event_link_reviews WHERE venue_id = $1 AND binding_review_id IS NOT NULL", [venueId]);

  /** October's notes of a derived status for a venue: still in its own table, and how many were copied. */
  const octoberStatusNotes = async (venueId: string): Promise<{ kept: number; copied: number }> => ({
    kept: await count("SELECT count(*)::int AS count FROM event_binding_reviews WHERE venue_id = $1 AND reason = 'event_status_derived'", [venueId]),
    copied: await count(`SELECT count(*)::int AS count FROM event_link_reviews l JOIN event_binding_reviews r ON r.id = l.binding_review_id
      WHERE l.venue_id = $1 AND r.reason = 'event_status_derived'`, [venueId]),
  });

  /** The join in force recorded for a record: how it was reached, and whether its event was made for it. */
  async function joinOf(kind: string, subjectId: string): Promise<readonly [path: string, eventMade: boolean] | null> {
    const [row] = (await legacy.query<{ path: string; event_made: boolean }>(`SELECT path, event_made FROM event_link_joins
      WHERE subject_kind = $1 AND subject_id = $2 AND undone_at IS NULL`, [kind, subjectId])).rows;
    return row === undefined ? null : [row.path, row.event_made];
  }

  const candidatesOf = async (subjectId: string): Promise<string[] | undefined> =>
    (await legacy.query<{ candidate_event_ids: string[] }>(`SELECT candidate_event_ids FROM event_link_reviews
      WHERE subject_id = $1 AND resolved_at IS NULL AND binding_review_id IS NULL`, [subjectId])).rows[0]?.candidate_event_ids;

  const venueEvents = (venueId: string): Promise<number> =>
    count("SELECT count(*)::int AS count FROM events WHERE venue_id = $1", [venueId]);

  const runJoin = async (): Promise<Row | undefined> => (await q("SELECT * FROM spine_join_old_records()")).rows[0];

  /** The planner's statistics on what the join reads, as a live database gathers them within a minute or so of the rows
   *  being written. A test that writes hundreds of groups and joins them at once has none: the planner then guesses,
   *  and a guess of a tiny table costs the join ten times as long. */
  const gatherStatistics = async (): Promise<void> => {
    await q(`ANALYZE "enquiries", "opportunities", "proposals", "events", "bookings", "event_configuration_links",
      "proposal_deposit_requests", "quotes"`);
  };

  const reviewDetails = async (venueId: string): Promise<string[]> =>
    (await legacy.query<{ detail: string }>("SELECT detail FROM event_link_reviews WHERE venue_id = $1", [venueId])).rows.map((row) => row.detail);

  /** Links with no join in force recorded for them, and joins in force whose record no longer holds their event. */
  const joinsWithoutRecord = (): Promise<number> => count(`SELECT ((
      SELECT count(*) FROM (
        SELECT 'enquiry' AS kind, x.id, x.event_id FROM enquiries x WHERE x.event_id IS NOT NULL
        UNION ALL SELECT 'opportunity', x.id, x.event_id FROM opportunities x WHERE x.event_id IS NOT NULL
        UNION ALL SELECT 'proposal', x.id, x.event_id FROM proposals x WHERE x.event_id IS NOT NULL
      ) linked
      WHERE NOT EXISTS (SELECT 1 FROM event_link_joins j WHERE j.subject_kind = linked.kind AND j.subject_id = linked.id
        AND j.event_id = linked.event_id AND j.undone_at IS NULL)
    ) + (
      SELECT count(*) FROM event_link_joins j WHERE j.undone_at IS NULL AND j.event_id IS DISTINCT FROM (CASE j.subject_kind
        WHEN 'enquiry' THEN (SELECT x.event_id FROM enquiries x WHERE x.id = j.subject_id)
        WHEN 'opportunity' THEN (SELECT x.event_id FROM opportunities x WHERE x.id = j.subject_id)
        WHEN 'proposal' THEN (SELECT x.event_id FROM proposals x WHERE x.id = j.subject_id)
        ELSE (SELECT x.event_id FROM proposal_deposit_requests x WHERE x.id = j.subject_id) END)
    ))::int AS count`);

  /** Any link, deposit request or join row whose event is another venue's. */
  const crossVenueLinks = (): Promise<number> => count(`SELECT count(*)::int AS count FROM (
      SELECT x.venue_id, x.event_id FROM enquiries x
      UNION ALL SELECT x.venue_id, x.event_id FROM opportunities x
      UNION ALL SELECT x.venue_id, x.event_id FROM proposals x
      UNION ALL SELECT x.venue_id, x.event_id FROM proposal_deposit_requests x
      UNION ALL SELECT x.venue_id, x.event_id FROM event_link_joins x
    ) l JOIN events e ON e.id = l.event_id WHERE e.venue_id <> l.venue_id`);

  async function snapshot(): Promise<Record<string, Row[]>> {
    const links = async (table: string): Promise<Row[]> => (await q(`SELECT id, event_id FROM ${table} ORDER BY id`)).rows;
    return {
      enquiries: await links("enquiries"),
      opportunities: await links("opportunities"),
      proposals: await links("proposals"),
      depositRequests: await links("proposal_deposit_requests"),
      events: (await q("SELECT id, status, deleted_at FROM events ORDER BY id")).rows,
      counts: (await q(`SELECT (SELECT count(*)::int FROM event_phases) AS phases, (SELECT count(*)::int FROM event_link_joins) AS joins,
        (SELECT count(*)::int FROM event_link_reviews) AS reviews`)).rows,
    };
  }

  it("joins what one path reaches, lists what is in doubt, makes an event where none can be reached, and changes nothing when run again", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    const mixedPlace = await place("join mixed"), cleanPlace = await place("join clean");
    const mixed = mixedPlace.venueId, clean = cleanPlace.venueId;
    const a = await caseA(mixedPlace), b = await caseB(mixedPlace), c = await caseC(mixedPlace);
    const d = { enquiry: await enquiry(mixedPlace, { state: "submitted" }) };
    const e = { enquiry: await enquiry(mixedPlace, { state: "rejected", replied: true }) };
    const f = await caseF(mixedPlace), g = await caseG(mixedPlace), h = await caseH(mixedPlace), i = await caseI(mixedPlace);
    const j = await caseJ(mixedPlace), k = await caseK(mixedPlace, true), l = await caseL(mixedPlace), m = await caseM(mixedPlace);
    await caseN(mixedPlace);
    const o = await caseO(mixedPlace), p = await caseP(mixedPlace);
    const rPlanFirst = await caseR(mixedPlace, true), rPlanSecond = await caseR(mixedPlace, false);
    const cleanA = await caseA(cleanPlace);
    await caseB(cleanPlace);
    await caseF(cleanPlace);
    await caseI(cleanPlace);
    await caseK(cleanPlace, false);
    const s = await caseS(mixedPlace, h.second, cleanA.enquiry), t = await caseT(mixedPlace);
    if (k.disagrees === null || k.deadRequest === null) throw new Error("Case K in `mixed` has its disagreements");
    const mixedEventsBefore = await venueEvents(mixed);

    await before.migrateToHead();

    // A: one new event; the enquiry, the deal and the proposal all on it.
    expect(new Set([await eventOf("enquiries", a.enquiry), await eventOf("opportunities", a.deal), await eventOf("proposals", a.proposal)]).size).toBe(1);
    expect(await eventRow(await eventOf("enquiries", a.enquiry))).toMatchObject({ status: "draft", guest_count: 0, starts_at: null, deleted_at: null });
    expect(await phaseCount(await eventOf("enquiries", a.enquiry))).toBe(8);
    // ...and they are a wedding's phases, key, name, order and minutes, as the API makes them.
    expect(await phasesOf(await eventOf("enquiries", a.enquiry))).toEqual(DEFAULT_PHASES);
    // B and F: the event one path reaches.
    expect(await eventOf("enquiries", b.enquiry)).toBe(b.event);
    expect(await eventOf("proposals", b.proposal)).toBe(b.event);
    expect(await eventOf("enquiries", f.enquiry)).toBe(f.event);
    // C and G: listed, not joined; C's deal and proposal wait with it.
    for (const [table, recordId] of [["enquiries", c.enquiry], ["opportunities", c.deal], ["proposals", c.proposal], ["enquiries", g.enquiry]] as const) {
      expect(await eventOf(table, recordId)).toBeNull();
    }
    // D, E, L, P: nothing. (L's types are trimmed as JavaScript trims, tab included.)
    for (const enquiryId of [d.enquiry, e.enquiry, l.enquiry, l.tabbed, l.nonBreaking, l.padded, p.enquiry]) {
      expect(await eventOf("enquiries", enquiryId)).toBeNull();
    }
    expect(await eventOf("opportunities", p.deal)).toBeNull();
    // H: the older open deal joins, the lost one joins as history, the newer open one is listed.
    expect(await eventOf("opportunities", h.first)).toBe(await eventOf("enquiries", h.enquiry));
    expect(await eventOf("opportunities", h.lost)).toBe(await eventOf("enquiries", h.enquiry));
    expect(await eventOf("opportunities", h.second)).toBeNull();
    // I: an event of its own for the open one, named by the deal; none for the lost one.
    expect((await eventRow(await eventOf("opportunities", i.open)))["name"]).toBe("Chamber dinner");
    expect(await eventOf("opportunities", i.lost)).toBeNull();
    // J. A declined one joins its plan's one event as history; reaching two, it is left, not listed.
    expect(await eventOf("proposals", j.draft)).toBeNull();
    expect(await eventOf("proposals", j.oneLink)).toBe(j.event);
    expect(await eventOf("proposals", j.twoLinks)).toBeNull();
    expect(await eventOf("proposals", j.noLink)).not.toBeNull();
    expect(await eventOf("proposals", j.declinedOne)).toBe(j.event);
    expect(await eventOf("proposals", j.declinedTwo)).toBeNull();
    // K: the disagreement is listed; so is a deposit request naming a deleted event, with its
    // deal's event as the candidate; the empty deposit request takes its proposal's event.
    expect(await eventOf("proposals", k.disagrees)).toBeNull();
    expect(await eventOf("proposals", k.deadRequest)).toBeNull();
    expect(await candidatesOf(k.deadRequest)).toEqual([k.w]);
    expect(await depositEvent(k.emptyRequest)).toBe(await eventOf("proposals", k.agrees));
    // O: the withdrawn enquiry is carried onto the event made for its proposal, named for it.
    expect(await eventOf("proposals", o.proposal)).not.toBeNull();
    expect(await eventOf("enquiries", o.enquiry)).toBe(await eventOf("proposals", o.proposal));
    expect(await eventRow(await eventOf("enquiries", o.enquiry))).toMatchObject({ name: "Ross", client_name: "Ross" });
    // R, in both orders: the plan's event, for the enquiry and both proposals; no event is made.
    for (const r of [rPlanFirst, rPlanSecond]) {
      expect([await eventOf("enquiries", r.enquiry), await eventOf("proposals", r.withPlan), await eventOf("proposals", r.withoutPlan)])
        .toEqual([r.y, r.y, r.y]);
    }
    // S, each path its own way. A deposit request in force names the event its proposal joins.
    expect(await eventOf("proposals", s.byRequest)).toBe(s.requestEvent);
    // A sent proposal for H's listed second open deal waits with it: no event, and not listed.
    expect(await eventOf("proposals", s.onSecondDeal)).toBeNull();
    // A viewing, a quote, or a live hold in a deleted event is work: each enquiry gets an event of its own.
    expect(await eventOf("enquiries", s.byHoldInDeletedEvent)).not.toBe(s.gone);
    // A withdrawn enquiry's open deal: one event, made for both, named for the enquiry.
    expect(await eventOf("opportunities", s.withdrawnDeal)).toBe(await eventOf("enquiries", s.withdrawn));
    expect(await eventRow(await eventOf("enquiries", s.withdrawn))).toMatchObject({ name: "Gray", client_name: "Gray" });
    // An open deal whose enquiry is another venue's is a deal with no enquiry: an event of its own, at its
    // own venue, named by it; the other venue's enquiry is on an event of its own venue.
    expect(await eventRow(await eventOf("opportunities", s.foreignDeal)))
      .toMatchObject({ venue_id: mixed, name: "Guild lunch", client_name: null });
    expect(await eventOf("enquiries", cleanA.enquiry)).not.toBe(await eventOf("opportunities", s.foreignDeal));
    // A deleted booking reaches nothing and is no work.
    expect(await eventOf("enquiries", s.deletedBooking)).toBeNull();
    // T: an enquiry whose own plan reaches two events is listed with both, and joined to neither.
    expect(await eventOf("enquiries", t.enquiry)).toBeNull();
    expect(await candidatesOf(t.enquiry)).toEqual([t.first, t.second].sort());

    // How each was joined.
    for (const [kind, subjectId, path, eventMade] of [
      ["enquiry", a.enquiry, "new_event", true], ["opportunity", a.deal, "enquiry", false], ["proposal", a.proposal, "deal", false],
      ["enquiry", b.enquiry, "enquiry_bookings", false], ["opportunity", b.deal, "enquiry", false], ["proposal", b.proposal, "deal", false],
      ["enquiry", f.enquiry, "plan_link", false], ["opportunity", i.open, "new_event", true],
      ["proposal", j.oneLink, "plan_link", false], ["proposal", j.noLink, "new_event", true], ["proposal", j.declinedOne, "plan_link", false],
      ["deposit_request", k.emptyRequest, "deal", false],
      ["enquiry", o.enquiry, "new_event", true], ["proposal", o.proposal, "enquiry", false],
      // R: the enquiry is joined first, to the one event its proposal's plan reaches, and both
      // proposals then take it through their enquiry.
      ["enquiry", rPlanFirst.enquiry, "proposal", false], ["proposal", rPlanFirst.withPlan, "enquiry", false],
      ["proposal", rPlanFirst.withoutPlan, "enquiry", false],
      ["enquiry", rPlanSecond.enquiry, "proposal", false], ["proposal", rPlanSecond.withPlan, "enquiry", false],
      ["proposal", rPlanSecond.withoutPlan, "enquiry", false],
      ["proposal", s.byRequest, "deposit_request", false], ["enquiry", s.byViewing, "new_event", true],
      ["enquiry", s.byQuote, "new_event", true], ["enquiry", s.byHoldInDeletedEvent, "new_event", true],
      ["proposal", s.agreed, "new_event", true], ["enquiry", s.withdrawn, "new_event", true],
      ["opportunity", s.withdrawnDeal, "enquiry", false], ["opportunity", s.foreignDeal, "new_event", true],
    ] as const) {
      expect([kind, subjectId, await joinOf(kind, subjectId)]).toEqual([kind, subjectId, [path, eventMade]]);
    }
    // What the migration's run did in `mixed`: 37 joins, 14 of them on an event made for them,
    // and 14 events made, each with its eight phases.
    expect(await count("SELECT count(*)::int AS count FROM event_link_joins WHERE venue_id = $1", [mixed])).toBe(37);
    expect(await count("SELECT count(*)::int AS count FROM event_link_joins WHERE venue_id = $1 AND event_made", [mixed])).toBe(14);
    expect(await venueEvents(mixed) - mixedEventsBefore).toBe(14);
    expect(await count(`SELECT count(*)::int AS count FROM event_phases ph JOIN event_link_joins jn ON jn.event_id = ph.event_id
      WHERE jn.venue_id = $1 AND jn.event_made`, [mixed])).toBe(112);
    // M: a readable name, never '' and never an address; a long occasion is cut, not refused.
    expect((await eventRow(await eventOf("enquiries", m.blank)))["name"]).toBe("Event");
    expect(await eventRow(await eventOf("enquiries", m.address))).toMatchObject({ name: "Event", client_name: null });
    expect(String((await eventRow(await eventOf("enquiries", m.longType)))["event_type"])).toHaveLength(80);

    // The list: exactly these open questions, and October's two questions copied once; its note
    // of a derived status is not a question, and stays where it was.
    expect(await openReviews(mixed)).toEqual(sorted([
      ["enquiry", c.enquiry, "reaches_many_events"], ["enquiry", g.enquiry, "paths_disagree"],
      ["opportunity", h.second, "second_open_deal"], ["proposal", j.twoLinks, "reaches_many_events"],
      ["proposal", k.disagrees, "paths_disagree"], ["proposal", k.deadRequest, "paths_disagree"],
      ["enquiry", t.enquiry, "reaches_many_events"],
    ]));
    expect(await copiedReviewCount(mixed)).toBe(2);
    expect(await octoberStatusNotes(mixed)).toEqual({ kept: 1, copied: 0 });
    expect(await openReviews(clean)).toEqual([]);
    // No review row holds a name or an address.
    expect(await reviewDetails(mixed)).not.toEqual(expect.arrayContaining([expect.stringMatching(/@|Gordon|Chamber/)]));
    // Every join is recorded, and nothing crossed venues.
    expect(await joinsWithoutRecord()).toBe(0);
    expect(await crossVenueLinks()).toBe(0);
    // The count (readSpineInvariant) agrees with the join: zero for `clean`; for `mixed`, exactly
    // what its records in doubt give, for a listed record and what waits on it keep no event.
    //   proposals 5: C's (waits on its listed enquiry); J's sent one whose plan reaches two events
    //                (listed); K's two whose deposit request names another event or a deleted one (listed);
    //                S's sent one for H's second open deal (waits on that listed deal)
    //   open deals 2: C's (waits on its listed enquiry); H's second open deal (listed)
    //   enquiries 2: C's, held in two events, and G's, held in one and planned in another (both listed)
    //   links to closed events 1: K's deposit request in force naming a deleted event (its proposal listed)
    // D, E, L, P, S's enquiry whose only booking is deleted, and T are not counted: unworked, turned
    // down, an access request, turned down with a lost deal, unworked, unworked (listed).
    expect(await readSpineInvariant(drizzle(legacy), clean)).toEqual(allZero);
    expect(await readSpineInvariant(drizzle(legacy), mixed)).toEqual({
      ...allZero, proposalsWithoutEvent: 5, openDealsWithoutEvent: 2, workedEnquiriesWithoutEvent: 2, linksToClosedEvents: 1,
    });

    // Run again: nothing changes.
    const unchanged = await snapshot();
    expect(await runJoin()).toEqual({ joined: 0, events_made: 0, listed: 0, deals_skipped: 0 });
    expect(await snapshot()).toEqual(unchanged);

    // A listed record is not touched, even once a path reaches it: one of C's two events is
    // deleted, so its held dates now sit in one; C still waits for a person.
    await q("UPDATE events SET deleted_at = now() WHERE id = $1", [c.second]);
    expect(await runJoin()).toEqual({ joined: 0, events_made: 0, listed: 0, deals_skipped: 0 });
    expect(await eventOf("enquiries", c.enquiry)).toBeNull();
    expect(await openReviews(mixed)).toContainEqual(["enquiry", c.enquiry, "reaches_many_events"]);

    // A writer gives a listed record its event: the next run closes its question, joined, by nobody.
    await q("UPDATE enquiries SET event_id = $1 WHERE id = $2", [g.x, g.enquiry]);
    expect(await runJoin()).toEqual({ joined: 0, events_made: 0, listed: 0, deals_skipped: 0 });
    expect((await q(`SELECT resolution, resolved_event_id, resolved_by, resolved_at IS NOT NULL AS resolved FROM event_link_reviews
      WHERE subject_id = $1 AND binding_review_id IS NULL`, [g.enquiry])).rows)
      .toEqual([{ resolution: "joined", resolved_event_id: g.x, resolved_by: null, resolved: true }]);

    // A writer gives P's lost deal an event: the next run carries the turned-down enquiry onto it.
    const later = await event(mixedPlace, "Given by a writer");
    await q("UPDATE opportunities SET event_id = $1 WHERE id = $2", [later, p.deal]);
    expect(await runJoin()).toEqual({ joined: 1, events_made: 0, listed: 0, deals_skipped: 0 });
    expect(await eventOf("enquiries", p.enquiry)).toBe(later);
    expect(await joinOf("enquiry", p.enquiry)).toEqual(["deal", false]);
  }, 180_000);

  // -- What a proposal with no event reaches -----------------------------------

  type Kind = "enquiry" | "opportunity" | "proposal";
  const TABLE_OF: Readonly<Record<Kind, LinkedTable>> = { enquiry: "enquiries", opportunity: "opportunities", proposal: "proposals" };

  /** The count's number of records of a kind that must have an event and have none. */
  const OWED_AN_EVENT: Readonly<Record<Kind, keyof SpineInvariant>> = {
    enquiry: "workedEnquiriesWithoutEvent", opportunity: "openDealsWithoutEvent", proposal: "proposalsWithoutEvent",
  };

  /** Whether the count counts a record with no event as owed one, asked of the count itself: the record is given an
   *  event of its own inside a transaction that is rolled back, and the count's number for its kind, `was` before,
   *  is read again. It moves only when the record was one of those counted. */
  async function countedAsOwed(venueId: string, kind: Kind, recordId: string, was: number): Promise<boolean> {
    const client = await legacy.connect();
    try {
      await client.query("BEGIN");
      const [given] = (await client.query<{ id: string }>(
        "INSERT INTO events (venue_id, name, status) VALUES ($1, 'TEST ONLY what the rules owe', 'draft') RETURNING id", [venueId])).rows;
      if (given === undefined) throw new Error("No event was made");
      await client.query(`UPDATE ${TABLE_OF[kind]} SET event_id = $1 WHERE id = $2`, [given.id, recordId]);
      return (await readSpineInvariant(drizzle(client), venueId))[OWED_AN_EVENT[kind]] !== was;
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  }

  /** What the join may never leave silently in a venue, each in a few words; none when the venue is as it should be.
   *  (1) A disagreeing link of its own writing. The count's own number (a proposal and its deal, or a deposit
   *  request and its proposal, on two events) must read `writtenBefore`: what it read before the runs, none unless
   *  the fixture wrote one itself. The join never writes one; where it would, it lists the record. (2) A record
   *  left with no event that nothing accounts for. One is accounted for when (a) it is listed; (b) it is a proposal
   *  under an open, undeleted deal with no event that is listed (the join holds a proposal with such a deal, and
   *  with no other); (c) its enquiry is listed, or it is a proposal under such a deal whose enquiry is listed; or
   *  (d) the rules owe it nothing, read from the count and never from a rule
   *  written here: the count's number for its kind reads zero in the venue, or does not count this record
   *  (countedAsOwed). `nameOf` names a record in what is given back. */
  async function silentIn(venueId: string, nameOf: (recordId: string) => string, writtenBefore = 0): Promise<string[]> {
    const counted = await readSpineInvariant(drizzle(legacy), venueId);
    const listed = new Set((await openReviews(venueId)).map(([, subjectId]) => subjectId));
    const waiting = (await legacy.query<{ kind: Kind; id: string; enquiry_id: string | null; deal_id: string | null; holds: boolean }>(`
      SELECT 'enquiry' AS kind, q.id, NULL::uuid AS enquiry_id, NULL::uuid AS deal_id, false AS holds FROM enquiries q
        WHERE q.venue_id = $1 AND q.event_id IS NULL
      UNION ALL SELECT 'opportunity', o.id, o.source_enquiry_id, NULL, o.deleted_at IS NULL AND o.stage = ANY ($2::text[]) FROM opportunities o
        WHERE o.venue_id = $1 AND o.event_id IS NULL
      UNION ALL SELECT 'proposal', p.id, p.enquiry_id, p.opportunity_id, false FROM proposals p
        WHERE p.venue_id = $1 AND p.event_id IS NULL`, [venueId, [...OPEN_OPPORTUNITY_STAGES]])).rows;
    // The deals a proposal waits with: open, undeleted, with no event.
    const dealsEnquiry = new Map(waiting.filter((row) => row.kind === "opportunity" && row.holds).map((row) => [row.id, row.enquiry_id] as const));
    const through = (enquiryId: string | null | undefined): boolean => typeof enquiryId === "string" && listed.has(enquiryId);
    const found: string[] = [];
    for (const row of waiting) {
      if (listed.has(row.id) || through(row.enquiry_id)) continue;
      if (row.kind === "proposal" && row.deal_id !== null && dealsEnquiry.has(row.deal_id)
        && (listed.has(row.deal_id) || through(dealsEnquiry.get(row.deal_id)))) continue;
      const owed = counted[OWED_AN_EVENT[row.kind]];
      if (owed !== 0 && await countedAsOwed(venueId, row.kind, row.id, owed)) found.push(`${nameOf(row.id)} has no event and nothing accounts for it`);
    }
    if (counted.disagreeingLinks !== writtenBefore) {
      found.push(`${String(counted.disagreeingLinks)} disagreeing link(s), ${String(writtenBefore)} of them written before the runs`);
    }
    return found.sort();
  }

  /** The records of one case, each by a short name, in a venue of its own. */
  interface Reaching { readonly place: Place; readonly records: ReadonlyArray<readonly [name: string, kind: Kind, id: string]> }

  /** What a reach group is written through: the rows of one venue, each new record's id given back. Every group
   *  below is written through one, so the same group can be written whole, in two parts with a run between,
   *  or with its records' times reversed. */
  interface ShapeWriter {
    event(name: string, deleted?: boolean): Promise<string>;
    /** An event of another venue, written at once, apart from the group's own rows. */
    elsewhere(name: string): Promise<string>;
    enquiry(input?: EnquiryInput): Promise<string>;
    hold(enquiryId: string, eventId: string | null): Promise<string>;
    deal(input?: DealInput): Promise<string>;
    proposal(input?: ProposalInput): Promise<string>;
    /** A floor plan linked to the events given. */
    planTo(...eventIds: readonly string[]): Promise<string>;
    depositRequest(proposalId: string, eventId: string | null): Promise<string>;
  }
  type Shape = (w: ShapeWriter) => Promise<Reaching["records"]>;

  /** The reach groups: each a few records in a venue of its own, written through a ShapeWriter. A venue of its own
   *  keeps a group's records, links, questions and count apart from every other group's. It does not give the group
   *  rounds of its own: the groups are settled by the same runs, whose rounds are the whole run's, and what is
   *  pinned for a group is how it ends in that company. */
  const SHAPES: ReadonlyArray<readonly [label: string, shape: Shape]> = [
    // A worked open enquiry with no held date and no plan; its sent proposal's plan reaches one event.
    ["open enquiry, its proposal's plan reaches one event", async (w) => {
      const y = await w.event("Y");
      const enquiryId = await w.enquiry({ replied: true });
      return [["enquiry", "enquiry", enquiryId], ["proposal", "proposal", await w.proposal({ enquiryId, plan: await w.planTo(y) })]];
    }],
    // The same, the proposal's plan reaching two events.
    ["open enquiry, its proposal's plan reaches two events", async (w) => {
      const y1 = await w.event("Y1"), y2 = await w.event("Y2");
      const enquiryId = await w.enquiry({ replied: true });
      return [["enquiry", "enquiry", enquiryId], ["proposal", "proposal", await w.proposal({ enquiryId, plan: await w.planTo(y1, y2) })]];
    }],
    // A worked open enquiry, its open deal, and a sent proposal naming both whose plan reaches one event.
    ["the triangle", async (w) => {
      const y = await w.event("Y");
      const enquiryId = await w.enquiry({ replied: true });
      const dealId = await w.deal({ stage: "qualified", enquiryId });
      return [["enquiry", "enquiry", enquiryId], ["deal", "opportunity", dealId],
        ["proposal", "proposal", await w.proposal({ enquiryId, dealId, plan: await w.planTo(y) })]];
    }],
    // An open deal with no enquiry whose sent proposal's plan reaches one event.
    ["a deal with no enquiry, its proposal's plan reaches one event", async (w) => {
      const y = await w.event("Y");
      const dealId = await w.deal({ stage: "qualified" });
      return [["deal", "opportunity", dealId], ["proposal", "proposal", await w.proposal({ dealId, plan: await w.planTo(y) })]];
    }],
    // An open deal on Y through its enquiry's held date; a newer open deal with no enquiry whose
    // proposal's plan reaches Y.
    ["a second open deal reaches an event through its proposal", async (w) => {
      const y = await w.event("Y");
      const enquiryId = await w.enquiry({ replied: true });
      await w.hold(enquiryId, y);
      const first = await w.deal({ stage: "qualified", enquiryId });
      const second = await w.deal({ stage: "new" });
      return [["enquiry", "enquiry", enquiryId], ["first deal", "opportunity", first], ["second deal", "opportunity", second],
        ["proposal", "proposal", await w.proposal({ dealId: second, plan: await w.planTo(y) })]];
    }],
    // An open deal with no enquiry whose two proposals' plans reach two events.
    ["a deal whose proposals reach two events", async (w) => {
      const y1 = await w.event("Y1"), y2 = await w.event("Y2");
      const dealId = await w.deal({ stage: "qualified" });
      return [["deal", "opportunity", dealId], ["first", "proposal", await w.proposal({ dealId, plan: await w.planTo(y1) })],
        ["second", "proposal", await w.proposal({ dealId, plan: await w.planTo(y2) })]];
    }],
    // A withdrawn enquiry, its open deal, and a sent proposal naming only the deal whose plan reaches one event.
    ["a closed enquiry's open deal reaches an event through its proposal", async (w) => {
      const y = await w.event("Y");
      const enquiryId = await w.enquiry({ state: "withdrawn" });
      const dealId = await w.deal({ stage: "qualified", enquiryId });
      return [["enquiry", "enquiry", enquiryId], ["deal", "opportunity", dealId],
        ["proposal", "proposal", await w.proposal({ dealId, plan: await w.planTo(y) })]];
    }],
    // A worked open enquiry held in X; its sent proposal's plan reaches Y.
    ["held in one event, its proposal's plan in another", async (w) => {
      const x = await w.event("X"), y = await w.event("Y");
      const enquiryId = await w.enquiry({ replied: true });
      await w.hold(enquiryId, x);
      return [["enquiry", "enquiry", enquiryId], ["proposal", "proposal", await w.proposal({ enquiryId, plan: await w.planTo(y) })]];
    }],
    // A worked open enquiry; its accepted proposal's deposit request in force names Y.
    ["open enquiry, its proposal's deposit request names an event", async (w) => {
      const y = await w.event("Y");
      const enquiryId = await w.enquiry({ replied: true });
      const accepted = await w.proposal({ status: "accepted", enquiryId });
      await w.depositRequest(accepted, y);
      return [["enquiry", "enquiry", enquiryId], ["proposal", "proposal", accepted]];
    }],
    // An accepted proposal with no deal or enquiry: its deposit request names Y, its plan reaches Z.
    ["a deposit request in one event, the plan in another", async (w) => {
      const y = await w.event("Y"), z = await w.event("Z");
      const accepted = await w.proposal({ status: "accepted", plan: await w.planTo(z) });
      await w.depositRequest(accepted, y);
      return [["proposal", "proposal", accepted]];
    }],
    // A worked open enquiry held in X, its open deal, and a sent proposal naming only the deal whose plan reaches Y.
    ["the deal's event in one event, the proposal's plan in another", async (w) => {
      const x = await w.event("X"), y = await w.event("Y");
      const enquiryId = await w.enquiry({ replied: true });
      await w.hold(enquiryId, x);
      const dealId = await w.deal({ stage: "qualified", enquiryId });
      return [["enquiry", "enquiry", enquiryId], ["deal", "opportunity", dealId],
        ["proposal", "proposal", await w.proposal({ dealId, plan: await w.planTo(y) })]];
    }],
    // A worked open enquiry with nothing of its own reaching an event, its open deal, and a sent
    // proposal naming only the deal whose plan reaches Y: the proposal is the deal's, not the enquiry's.
    ["open enquiry, its deal's proposal names only the deal", async (w) => {
      const y = await w.event("Y");
      const enquiryId = await w.enquiry({ replied: true });
      const dealId = await w.deal({ stage: "qualified", enquiryId });
      return [["enquiry", "enquiry", enquiryId], ["deal", "opportunity", dealId],
        ["proposal", "proposal", await w.proposal({ dealId, plan: await w.planTo(y) })]];
    }],
    // Near neighbours: each a worked open enquiry whose proposal reaches nothing that counts.
    ["a deleted proposal", async (w) => {
      const y = await w.event("Y");
      const enquiryId = await w.enquiry({ replied: true });
      return [["enquiry", "enquiry", enquiryId],
        ["proposal", "proposal", await w.proposal({ enquiryId, plan: await w.planTo(y), deleted: true })]];
    }],
    ["a plan linked only to a deleted event", async (w) => {
      const gone = await w.event("deleted", true);
      const enquiryId = await w.enquiry({ replied: true });
      return [["enquiry", "enquiry", enquiryId], ["proposal", "proposal", await w.proposal({ enquiryId, plan: await w.planTo(gone) })]];
    }],
    ["a plan linked only to another venue's event", async (w) => {
      const theirs = await w.elsewhere("another venue's");
      const enquiryId = await w.enquiry({ replied: true });
      return [["enquiry", "enquiry", enquiryId], ["proposal", "proposal", await w.proposal({ enquiryId, plan: await w.planTo(theirs) })]];
    }],
    ["a proposal that need not have an event, its plan reaching two", async (w) => {
      const y1 = await w.event("Y1"), y2 = await w.event("Y2");
      const enquiryId = await w.enquiry({ replied: true });
      return [["enquiry", "enquiry", enquiryId],
        ["proposal", "proposal", await w.proposal({ status: "declined", enquiryId, plan: await w.planTo(y1, y2) })]];
    }],
    // A worked open enquiry with two open deals; the second's proposal names only that deal, and its
    // plan reaches Y. Nothing is made while a deal of the enquiry can still join Y.
    ["a worked enquiry's second deal reaches an event through its proposal", async (w) => {
      const y = await w.event("Y");
      const enquiryId = await w.enquiry({ replied: true });
      const first = await w.deal({ stage: "qualified", enquiryId });
      const second = await w.deal({ stage: "qualified", enquiryId });
      return [["enquiry", "enquiry", enquiryId], ["first deal", "opportunity", first], ["second deal", "opportunity", second],
        ["proposal", "proposal", await w.proposal({ dealId: second, plan: await w.planTo(y) })]];
    }],
    // Proposals whose enquiry is not their deal's enquiry (their deal from another enquiry, or from none).
    // The deal comes from an enquiry held in E; the proposal's own enquiry is worked and has nothing else.
    ["a proposal under another enquiry's deal, that enquiry held in an event", async (w) => {
      const e = await w.event("E");
      const dealsEnquiry = await w.enquiry();
      await w.hold(dealsEnquiry, e);
      const dealId = await w.deal({ stage: "qualified", enquiryId: dealsEnquiry });
      const enquiryId = await w.enquiry({ replied: true });
      return [["deal's enquiry", "enquiry", dealsEnquiry], ["deal", "opportunity", dealId], ["enquiry", "enquiry", enquiryId],
        ["proposal", "proposal", await w.proposal({ dealId, enquiryId })]];
    }],
    // A deal with no enquiry reaching E through another proposal's plan.
    ["a proposal under a deal whose other proposal's plan reaches an event", async (w) => {
      const e = await w.event("E");
      const dealId = await w.deal({ stage: "qualified" });
      const sibling = await w.proposal({ dealId, plan: await w.planTo(e) });
      const enquiryId = await w.enquiry({ replied: true });
      return [["deal", "opportunity", dealId], ["sibling", "proposal", sibling], ["enquiry", "enquiry", enquiryId],
        ["proposal", "proposal", await w.proposal({ dealId, enquiryId })]];
    }],
    // A deal with no enquiry reaching E through another proposal's deposit request.
    ["a proposal under a deal whose other proposal's deposit request names an event", async (w) => {
      const e = await w.event("E");
      const dealId = await w.deal({ stage: "qualified" });
      const sibling = await w.proposal({ status: "accepted", dealId });
      await w.depositRequest(sibling, e);
      const enquiryId = await w.enquiry({ replied: true });
      return [["deal", "opportunity", dealId], ["sibling", "proposal", sibling], ["enquiry", "enquiry", enquiryId],
        ["proposal", "proposal", await w.proposal({ dealId, enquiryId })]];
    }],
    // A deal with no enquiry; its one proposal names an enquiry held in E.
    ["a deal with no enquiry, its proposal's enquiry held in an event", async (w) => {
      const e = await w.event("E");
      const dealId = await w.deal({ stage: "qualified" });
      const enquiryId = await w.enquiry();
      await w.hold(enquiryId, e);
      return [["deal", "opportunity", dealId], ["enquiry", "enquiry", enquiryId],
        ["proposal", "proposal", await w.proposal({ dealId, enquiryId })]];
    }],
    // The same, the proposal's enquiry worked and holding nothing.
    ["a deal with no enquiry, its proposal's enquiry worked", async (w) => {
      const dealId = await w.deal({ stage: "qualified" });
      const enquiryId = await w.enquiry({ replied: true });
      return [["deal", "opportunity", dealId], ["enquiry", "enquiry", enquiryId],
        ["proposal", "proposal", await w.proposal({ dealId, enquiryId })]];
    }],
    // Two worked enquiries; a proposal of the second is under the first's open deal.
    ["two worked enquiries, one's proposal under the other's open deal", async (w) => {
      const dealsEnquiry = await w.enquiry({ replied: true });
      const dealId = await w.deal({ stage: "qualified", enquiryId: dealsEnquiry });
      const enquiryId = await w.enquiry({ replied: true });
      return [["deal's enquiry", "enquiry", dealsEnquiry], ["deal", "opportunity", dealId], ["enquiry", "enquiry", enquiryId],
        ["proposal", "proposal", await w.proposal({ dealId, enquiryId })]];
    }],
    // The same, the deal lost.
    ["two worked enquiries, one's proposal under the other's lost deal", async (w) => {
      const dealsEnquiry = await w.enquiry({ replied: true });
      const dealId = await w.deal({ stage: "lost", enquiryId: dealsEnquiry });
      const enquiryId = await w.enquiry({ replied: true });
      return [["deal's enquiry", "enquiry", dealsEnquiry], ["deal", "opportunity", dealId], ["enquiry", "enquiry", enquiryId],
        ["proposal", "proposal", await w.proposal({ dealId, enquiryId })]];
    }],
    // An enquiry held in X; its proposal is under a worked enquiry's lost deal.
    ["held in an event, its proposal under another enquiry's lost deal", async (w) => {
      const x = await w.event("X");
      const enquiryId = await w.enquiry();
      await w.hold(enquiryId, x);
      const dealsEnquiry = await w.enquiry({ replied: true });
      const dealId = await w.deal({ stage: "lost", enquiryId: dealsEnquiry });
      return [["enquiry", "enquiry", enquiryId], ["deal's enquiry", "enquiry", dealsEnquiry], ["deal", "opportunity", dealId],
        ["proposal", "proposal", await w.proposal({ dealId, enquiryId })]];
    }],
    // A worked open enquiry with two open deals, each with a proposal naming only that deal, the
    // two plans reaching two events.
    ["a worked enquiry's two deals reach two events through their proposals", async (w) => {
      const y = await w.event("Y"), z = await w.event("Z");
      const enquiryId = await w.enquiry({ replied: true });
      const first = await w.deal({ stage: "qualified", enquiryId });
      const second = await w.deal({ stage: "qualified", enquiryId });
      return [["enquiry", "enquiry", enquiryId], ["first deal", "opportunity", first], ["second deal", "opportunity", second],
        ["first proposal", "proposal", await w.proposal({ dealId: first, plan: await w.planTo(y) })],
        ["second proposal", "proposal", await w.proposal({ dealId: second, plan: await w.planTo(z) })]];
    }],
    // A worked open enquiry whose own deal's proposal reaches Y, and whose proposal under another
    // enquiry's deal sits, through that deal, in E.
    ["a worked enquiry's deal reaches one event, its proposal under another's deal another", async (w) => {
      const e = await w.event("E");
      const dealsEnquiry = await w.enquiry();
      await w.hold(dealsEnquiry, e);
      const othersDeal = await w.deal({ stage: "qualified", enquiryId: dealsEnquiry });
      const y = await w.event("Y");
      const enquiryId = await w.enquiry({ replied: true });
      const ownDeal = await w.deal({ stage: "qualified", enquiryId });
      return [["deal's enquiry", "enquiry", dealsEnquiry], ["other's deal", "opportunity", othersDeal], ["enquiry", "enquiry", enquiryId],
        ["own deal", "opportunity", ownDeal], ["own deal's proposal", "proposal", await w.proposal({ dealId: ownDeal, plan: await w.planTo(y) })],
        ["proposal", "proposal", await w.proposal({ dealId: othersDeal, enquiryId })]];
    }],
    // Two worked enquiries, each with a proposal under the other's open deal.
    ["two worked enquiries, each with a proposal under the other's deal", async (w) => {
      const first = await w.enquiry({ replied: true }), second = await w.enquiry({ replied: true });
      const firstDeal = await w.deal({ stage: "qualified", enquiryId: first });
      const secondDeal = await w.deal({ stage: "qualified", enquiryId: second });
      return [["first", "enquiry", first], ["second", "enquiry", second], ["first deal", "opportunity", firstDeal],
        ["second deal", "opportunity", secondDeal],
        ["first's proposal", "proposal", await w.proposal({ dealId: secondDeal, enquiryId: first })],
        ["second's proposal", "proposal", await w.proposal({ dealId: firstDeal, enquiryId: second })]];
    }],
    // A worked enquiry whose proposal sits under a lost deal of no enquiry (a deal that never gets an event),
    // with an open deal of its own; a second worked enquiry whose proposal sits under that open deal. Written
    // the first enquiry first, the second first, and with the lost deal from a withdrawn enquiry.
    ...([["first", false], ["second", false], ["first", true]] as const).map(([older, deadsEnquiry]): readonly [string, Shape] => [
      `a proposal under a deal that never gets an event, and another's under its enquiry's open deal (${older} written first${
        deadsEnquiry ? ", the dead deal from a withdrawn enquiry" : ""})`,
      async (w) => {
        const pair: Record<string, string> = {};
        for (const name of older === "first" ? ["first", "second"] : ["second", "first"]) pair[name] = await w.enquiry({ replied: true });
        const first = pair["first"], second = pair["second"];
        if (first === undefined || second === undefined) throw new Error("No enquiries");
        const withdrawn = deadsEnquiry ? await w.enquiry({ state: "withdrawn" }) : undefined;
        const dead = await w.deal(withdrawn === undefined ? { stage: "lost" } : { stage: "lost", enquiryId: withdrawn });
        const firstsDeal = await w.deal({ stage: "qualified", enquiryId: first });
        return [["first", "enquiry", first], ["second", "enquiry", second], ["dead deal", "opportunity", dead],
          ["first's deal", "opportunity", firstsDeal],
          ["first's proposal", "proposal", await w.proposal({ dealId: dead, enquiryId: first })],
          ["second's proposal", "proposal", await w.proposal({ dealId: firstsDeal, enquiryId: second })]];
      },
    ]),
    // A withdrawn enquiry's lost deal with a worked enquiry's sent proposal under it; the withdrawn enquiry's held
    // date, in X, is written last. Whole, all four end in X. Cut before the held date, the first run gives the
    // proposal its own enquiry's new event; the deal must then not follow its enquiry into X beside it.
    ["a proposal under another enquiry's lost deal, that enquiry's held date written last", async (w) => {
      const dealsEnquiry = await w.enquiry({ state: "withdrawn" });
      const dealId = await w.deal({ stage: "lost", enquiryId: dealsEnquiry });
      const enquiryId = await w.enquiry({ replied: true });
      const proposalId = await w.proposal({ dealId, enquiryId });
      await w.hold(dealsEnquiry, await w.event("X"));
      return [["deal's enquiry", "enquiry", dealsEnquiry], ["deal", "opportunity", dealId], ["enquiry", "enquiry", enquiryId],
        ["proposal", "proposal", proposalId]];
    }],
    // Three withdrawn enquiries, each with a lost deal and a sent proposal under the next one's deal: a ring none
    // of whose members step 1 can make. Each proposal must have an event, so step 3 makes them.
    ["three withdrawn enquiries, each with a sent proposal under the next one's lost deal", async (w) => {
      const a = await w.enquiry({ state: "withdrawn" }), b = await w.enquiry({ state: "withdrawn" }), c = await w.enquiry({ state: "withdrawn" });
      const dealA = await w.deal({ stage: "lost", enquiryId: a }), dealB = await w.deal({ stage: "lost", enquiryId: b });
      const dealC = await w.deal({ stage: "lost", enquiryId: c });
      return [["A", "enquiry", a], ["B", "enquiry", b], ["C", "enquiry", c], ["deal A", "opportunity", dealA],
        ["deal B", "opportunity", dealB], ["deal C", "opportunity", dealC],
        ["A>B", "proposal", await w.proposal({ dealId: dealB, enquiryId: a })],
        ["B>C", "proposal", await w.proposal({ dealId: dealC, enquiryId: b })],
        ["C>A", "proposal", await w.proposal({ dealId: dealA, enquiryId: c })]];
    }],
  ];

  it("counts what a proposal with no event reaches before it makes an event, and lists what disagrees", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    // Every fixture id by a short name, so an outcome reads in names; an event the join made reads "made".
    const names = new Map<string, string>();
    const named = (name: string, value: string): string => { names.set(value, name); return value; };
    const nameOf = (value: string | null): string | null => (value === null ? null : names.get(value) ?? "made");
    const planTo = async (p: Place, ...eventIds: readonly string[]): Promise<string> => {
      const planId = await plan(p);
      for (const eventId of eventIds) await linkPlan(eventId, planId);
      return planId;
    };
    const elsewhere = await place("reach elsewhere");

    /** Each record's event and join, the events made, the open questions with their candidates, and the count's non-zero numbers. */
    async function outcome(c: Reaching, eventsBefore: number) {
      const records: Record<string, unknown> = {};
      for (const [name, kind, recordId] of c.records) {
        records[name] = { event: nameOf(await eventOf(TABLE_OF[kind], recordId)), join: await joinOf(kind, recordId) };
      }
      const listed = (await legacy.query<{ subject_id: string; reason: string; candidate_event_ids: string[] }>(
        `SELECT subject_id, reason, candidate_event_ids FROM event_link_reviews
        WHERE venue_id = $1 AND resolved_at IS NULL AND binding_review_id IS NULL`, [c.place.venueId])).rows
        .map((row) => [nameOf(row.subject_id), row.reason, row.candidate_event_ids.map(nameOf).sort()] as const)
        .sort((x, y) => String(x[0]).localeCompare(String(y[0])));
      const counted = Object.entries(await readSpineInvariant(drizzle(legacy), c.place.venueId)).filter(([, value]) => value !== 0);
      return { records, made: await venueEvents(c.place.venueId) - eventsBefore, listed, count: Object.fromEntries(counted) };
    }

    /** The rows of a shape, written at once into one venue, its events named as the shape names them. */
    const directWriter = (p: Place): ShapeWriter => ({
      event: async (name, deleted = false) => named(name, await event(p, name, deleted)),
      elsewhere: async (name) => named(name, await event(elsewhere, name)),
      enquiry: (input) => enquiry(p, input),
      hold: (enquiryId, eventId) => hold(p, enquiryId, eventId),
      deal: (input) => deal(p, input),
      proposal: (input) => proposal(p, input),
      planTo: (...eventIds) => planTo(p, ...eventIds),
      depositRequest: (proposalId, eventId) => depositRequest(p, proposalId, eventId),
    });
    const cases = new Map<string, { readonly reaching: Reaching; readonly eventsBefore: number }>();
    for (const [label, shape] of SHAPES) {
      const p = await place(`reach ${label}`);
      const records = await shape(directWriter(p));
      for (const [name, , recordId] of records) named(name, recordId);
      cases.set(label, { reaching: { place: p, records }, eventsBefore: await venueEvents(p.venueId) });
    }

    // The migration's run, then runs as the nightly makes them until one changes nothing: the groups written
    // together need more rounds than one run makes (the rounds are the run's, over every venue), and these
    // groups end the same whether one run settles them or several do.
    await before.migrateToHead();
    for (let runs = 1; ; runs += 1) {
      const ran = await runJoin();
      if (ran?.["joined"] === 0 && ran["events_made"] === 0 && ran["listed"] === 0) {
        console.log(`reach groups: settled by the migration's run and ${String(runs)} more, the last changing nothing`);
        break;
      }
      if (runs === 4) throw new Error("Four runs after the migration's still changed something");
    }

    const outcomes: Record<string, unknown> = {};
    for (const [label, { reaching, eventsBefore }] of cases) outcomes[label] = await outcome(reaching, eventsBefore);
    const joined = (path: string) => [path, false] as const;
    expect(outcomes).toEqual({
      // Joined to Y in one run; no event is made, nothing is listed, the count is zero.
      "open enquiry, its proposal's plan reaches one event": { made: 0, listed: [], count: {}, records: {
        enquiry: { event: "Y", join: joined("proposal") }, proposal: { event: "Y", join: joined("enquiry") } } },
      // The enquiry is listed with both events; its proposal waits with it; nothing is made.
      "open enquiry, its proposal's plan reaches two events": { made: 0,
        listed: [["enquiry", "reaches_many_events", ["Y1", "Y2"]]],
        count: { proposalsWithoutEvent: 1, workedEnquiriesWithoutEvent: 1 }, records: {
          enquiry: { event: null, join: null }, proposal: { event: null, join: null } } },
      // All three on Y in one run: no wait that nothing resolves.
      "the triangle": { made: 0, listed: [], count: {}, records: {
        enquiry: { event: "Y", join: joined("proposal") }, deal: { event: "Y", join: joined("enquiry") },
        proposal: { event: "Y", join: joined("deal") } } },
      // The deal joins the event its proposal reaches, and the proposal joins it through its deal.
      "a deal with no enquiry, its proposal's plan reaches one event": { made: 0, listed: [], count: {}, records: {
        deal: { event: "Y", join: joined("proposal") }, proposal: { event: "Y", join: joined("deal") } } },
      // The second open deal is listed as the one-open-deal rule lists one; its proposal waits with it.
      "a second open deal reaches an event through its proposal": { made: 0,
        listed: [["second deal", "second_open_deal", ["Y"]]],
        count: { openDealsWithoutEvent: 1, proposalsWithoutEvent: 1 }, records: {
          enquiry: { event: "Y", join: joined("enquiry_bookings") },
          "first deal": { event: "Y", join: joined("enquiry") }, "second deal": { event: null, join: null },
          proposal: { event: null, join: null } } },
      // The deal is listed with both events; its proposals wait with it.
      "a deal whose proposals reach two events": { made: 0,
        listed: [["deal", "reaches_many_events", ["Y1", "Y2"]]],
        count: { openDealsWithoutEvent: 1, proposalsWithoutEvent: 2 }, records: {
          deal: { event: null, join: null }, first: { event: null, join: null }, second: { event: null, join: null } } },
      // The deal joins Y through its proposal, its proposal through the deal, and the enquiry, next
      // round, through its deal: nothing is made.
      "a closed enquiry's open deal reaches an event through its proposal": { made: 0, listed: [], count: {}, records: {
        enquiry: { event: "Y", join: joined("deal") }, deal: { event: "Y", join: joined("proposal") },
        proposal: { event: "Y", join: joined("deal") } } },
      // The enquiry is listed: its held date and its proposal's plan disagree. The proposal waits with it.
      "held in one event, its proposal's plan in another": { made: 0,
        listed: [["enquiry", "paths_disagree", ["X", "Y"]]],
        count: { proposalsWithoutEvent: 1, workedEnquiriesWithoutEvent: 1 }, records: {
          enquiry: { event: null, join: null }, proposal: { event: null, join: null } } },
      // The deposit request's event reaches the enquiry: both on Y, nothing made.
      "open enquiry, its proposal's deposit request names an event": { made: 0, listed: [], count: {}, records: {
        enquiry: { event: "Y", join: joined("proposal") }, proposal: { event: "Y", join: joined("enquiry") } } },
      // Listed, not joined to the request's event.
      "a deposit request in one event, the plan in another": { made: 0,
        listed: [["proposal", "paths_disagree", ["Y", "Z"]]],
        count: { proposalsWithoutEvent: 1 }, records: { proposal: { event: null, join: null } } },
      // The enquiry and its deal on X; the proposal, whose plan reaches Y, is listed, not joined to X.
      "the deal's event in one event, the proposal's plan in another": { made: 0,
        listed: [["proposal", "paths_disagree", ["X", "Y"]]],
        count: { proposalsWithoutEvent: 1 }, records: {
          enquiry: { event: "X", join: joined("enquiry_bookings") }, deal: { event: "X", join: joined("enquiry") },
          proposal: { event: null, join: null } } },
      // Nothing is made while the deal can still join Y: it joins Y through its proposal, the proposal
      // through it, and the enquiry, next round, through its deal.
      "open enquiry, its deal's proposal names only the deal": { made: 0, listed: [], count: {}, records: {
        enquiry: { event: "Y", join: joined("deal") }, deal: { event: "Y", join: joined("proposal") },
        proposal: { event: "Y", join: joined("deal") } } },
      // The neighbours count for nothing: the enquiry gets an event of its own, and a live proposal joins it.
      "a deleted proposal": { made: 1, listed: [], count: {}, records: {
        enquiry: { event: "made", join: ["new_event", true] }, proposal: { event: null, join: null } } },
      "a plan linked only to a deleted event": { made: 1, listed: [], count: {}, records: {
        enquiry: { event: "made", join: ["new_event", true] }, proposal: { event: "made", join: joined("enquiry") } } },
      "a plan linked only to another venue's event": { made: 1, listed: [], count: {}, records: {
        enquiry: { event: "made", join: ["new_event", true] }, proposal: { event: "made", join: joined("enquiry") } } },
      "a proposal that need not have an event, its plan reaching two": { made: 1, listed: [], count: {}, records: {
        enquiry: { event: "made", join: ["new_event", true] }, proposal: { event: "made", join: joined("enquiry") } } },
      // The second deal joins Y through its proposal, the enquiry follows it, and the first deal, open
      // where an open deal already is, is listed.
      "a worked enquiry's second deal reaches an event through its proposal": { made: 0,
        listed: [["first deal", "second_open_deal", ["Y"]]], count: { openDealsWithoutEvent: 1 }, records: {
          enquiry: { event: "Y", join: joined("deal") }, "first deal": { event: null, join: null },
          "second deal": { event: "Y", join: joined("proposal") }, proposal: { event: "Y", join: joined("deal") } } },
      // A proposal whose enquiry is not its deal's: its deal joins E as its own paths say, the proposal
      // through its deal, and its enquiry, with nothing else of its own, through the proposal.
      "a proposal under another enquiry's deal, that enquiry held in an event": { made: 0, listed: [], count: {}, records: {
        "deal's enquiry": { event: "E", join: joined("enquiry_bookings") }, deal: { event: "E", join: joined("enquiry") },
        enquiry: { event: "E", join: joined("proposal") }, proposal: { event: "E", join: joined("deal") } } },
      "a proposal under a deal whose other proposal's plan reaches an event": { made: 0, listed: [], count: {}, records: {
        deal: { event: "E", join: joined("proposal") }, sibling: { event: "E", join: joined("deal") },
        enquiry: { event: "E", join: joined("proposal") }, proposal: { event: "E", join: joined("deal") } } },
      "a proposal under a deal whose other proposal's deposit request names an event": { made: 0, listed: [], count: {}, records: {
        deal: { event: "E", join: joined("proposal") }, sibling: { event: "E", join: joined("deal") },
        enquiry: { event: "E", join: joined("proposal") }, proposal: { event: "E", join: joined("deal") } } },
      // The enquiry stays where its held date is; the deal, reaching nothing, has an event made; the
      // proposal, between the two, is listed rather than joined to either.
      "a deal with no enquiry, its proposal's enquiry held in an event": { made: 1,
        listed: [["proposal", "paths_disagree", ["E", "made"]]], count: { proposalsWithoutEvent: 1 }, records: {
          deal: { event: "made", join: ["new_event", true] }, enquiry: { event: "E", join: joined("enquiry_bookings") },
          proposal: { event: null, join: null } } },
      // The enquiry has nothing of its own: it waits for the deal's event and joins it through the proposal.
      "a deal with no enquiry, its proposal's enquiry worked": { made: 1, listed: [], count: {}, records: {
        deal: { event: "made", join: ["new_event", true] }, enquiry: { event: "made", join: joined("proposal") },
        proposal: { event: "made", join: joined("deal") } } },
      // One event, made for the deal's enquiry; the other enquiry waits for it and joins through its proposal.
      "two worked enquiries, one's proposal under the other's open deal": { made: 1, listed: [], count: {}, records: {
        "deal's enquiry": { event: "made", join: ["new_event", true] }, deal: { event: "made", join: joined("enquiry") },
        enquiry: { event: "made", join: joined("proposal") }, proposal: { event: "made", join: joined("deal") } } },
      "two worked enquiries, one's proposal under the other's lost deal": { made: 1, listed: [], count: {}, records: {
        "deal's enquiry": { event: "made", join: ["new_event", true] }, deal: { event: "made", join: joined("enquiry") },
        enquiry: { event: "made", join: joined("proposal") }, proposal: { event: "made", join: joined("deal") } } },
      // The enquiry stays in X; the lost deal follows its own enquiry's made event; the proposal is listed.
      "held in an event, its proposal under another enquiry's lost deal": { made: 1,
        listed: [["proposal", "paths_disagree", ["X", "made"]]], count: { proposalsWithoutEvent: 1 }, records: {
          enquiry: { event: "X", join: joined("enquiry_bookings") }, "deal's enquiry": { event: "made", join: ["new_event", true] },
          deal: { event: "made", join: joined("enquiry") }, proposal: { event: null, join: null } } },
      // Each deal joins the event its own proposal reaches; the enquiry, with deals in two events, is listed.
      "a worked enquiry's two deals reach two events through their proposals": { made: 0,
        listed: [["enquiry", "reaches_many_events", ["Y", "Z"]]], count: { workedEnquiriesWithoutEvent: 1 }, records: {
          enquiry: { event: null, join: null }, "first deal": { event: "Y", join: joined("proposal") },
          "second deal": { event: "Z", join: joined("proposal") }, "first proposal": { event: "Y", join: joined("deal") },
          "second proposal": { event: "Z", join: joined("deal") } } },
      // The enquiry joins E through its proposal under the other's deal; its own open deal would follow
      // it, but E has the other's open deal, so it is listed, and its proposal waits with it.
      "a worked enquiry's deal reaches one event, its proposal under another's deal another": { made: 0,
        listed: [["own deal", "second_open_deal", ["E"]]], count: { openDealsWithoutEvent: 1, proposalsWithoutEvent: 1 }, records: {
          "deal's enquiry": { event: "E", join: joined("enquiry_bookings") }, "other's deal": { event: "E", join: joined("enquiry") },
          enquiry: { event: "E", join: joined("proposal") }, "own deal": { event: null, join: null },
          "own deal's proposal": { event: null, join: null }, proposal: { event: "E", join: joined("deal") } } },
      // Each waits for the other's deal. With nothing else, the older is made an event; the other then
      // joins it through its proposal under the older's deal, which joined it; the second open deal is
      // listed there, and the proposal under it waits with it.
      "two worked enquiries, each with a proposal under the other's deal": { made: 1,
        listed: [["second deal", "second_open_deal", ["made"]]], count: { openDealsWithoutEvent: 1, proposalsWithoutEvent: 1 }, records: {
          first: { event: "made", join: ["new_event", true] }, second: { event: "made", join: joined("proposal") },
          "first deal": { event: "made", join: joined("enquiry") }, "second deal": { event: null, join: null },
          "first's proposal": { event: null, join: null }, "second's proposal": { event: "made", join: joined("deal") } } },
      // Whichever enquiry is older: the first, whose other deal can never get an event, is made one; the
      // second waits while the first can still get one, then joins it through its proposal under the first's
      // deal, which joined it; nothing is listed.
      ...Object.fromEntries(["first written first", "second written first", "first written first, the dead deal from a withdrawn enquiry"]
        .map((how) => [`a proposal under a deal that never gets an event, and another's under its enquiry's open deal (${how})`, {
          made: 1, listed: [], count: {}, records: {
            first: { event: "made", join: ["new_event", true] }, second: { event: "made", join: joined("proposal") },
            "dead deal": { event: null, join: null }, "first's deal": { event: "made", join: joined("enquiry") },
            "first's proposal": { event: "made", join: joined("enquiry") }, "second's proposal": { event: "made", join: joined("deal") } } }])),
      // Written whole, the deal's enquiry is held in X from the first round: all four end in X, nothing is made.
      "a proposal under another enquiry's lost deal, that enquiry's held date written last": { made: 0, listed: [], count: {}, records: {
        "deal's enquiry": { event: "X", join: joined("enquiry_bookings") }, deal: { event: "X", join: joined("enquiry") },
        enquiry: { event: "X", join: joined("proposal") }, proposal: { event: "X", join: joined("deal") } } },
      // A cycle round makes an event for A through its proposal (the oldest), then one for B; C, whose proposal is
      // under A's deal, joins A's. Each proposal sits in its own enquiry's event. B's deal would follow B while the
      // proposal under it is in A's event, and C's deal would follow C into A's event while the proposal under it
      // is in B's: neither is joined, both are listed with the two events, and no proposal is on another event
      // than its deal.
      "three withdrawn enquiries, each with a sent proposal under the next one's lost deal": { made: 2,
        listed: [["deal B", "paths_disagree", ["made", "made"]], ["deal C", "paths_disagree", ["made", "made"]]], count: {}, records: {
          A: { event: "made", join: ["new_event", true] }, B: { event: "made", join: ["new_event", true] },
          C: { event: "made", join: joined("proposal") }, "deal A": { event: "made", join: joined("enquiry") },
          "deal B": { event: null, join: null }, "deal C": { event: null, join: null },
          "A>B": { event: "made", join: joined("enquiry") }, "B>C": { event: "made", join: joined("enquiry") },
          "C>A": { event: "made", join: joined("deal") } } },
    });
    // A neighbour's proposal joined the event made for its enquiry, not another.
    for (const label of ["a plan linked only to a deleted event", "a plan linked only to another venue's event",
      "a proposal that need not have an event, its plan reaching two"]) {
      const records = cases.get(label)?.reaching.records ?? [];
      const [enquiryId, proposalId] = [records[0]?.[2] ?? "", records[1]?.[2] ?? ""];
      expect(await eventOf("proposals", proposalId)).toBe(await eventOf("enquiries", enquiryId));
    }
    // Run again: nothing changes; every join is recorded, and nothing crossed venues.
    expect(await runJoin()).toEqual({ joined: 0, events_made: 0, listed: 0, deals_skipped: 0 });
    expect(await joinsWithoutRecord()).toBe(0);
    expect(await crossVenueLinks()).toBe(0);

    // After the release. An enquiry a writer has given its link X, whose sent proposal's plan
    // reaches Y: the proposal is listed, and the enquiry is untouched. And a proposal already joined
    // (by a writer, to Z) counts through its event, never through its plan: its enquiry joins Z.
    const linked = await place("reach after, linked by a writer");
    const x = named("X", await event(linked, "X")), y = named("Y", await event(linked, "Y"));
    const linkedEnquiry = named("enquiry", await enquiry(linked, { replied: true }));
    await q("UPDATE enquiries SET event_id = $1 WHERE id = $2", [x, linkedEnquiry]);
    const linkedProposal = named("proposal", await proposal(linked, { enquiryId: linkedEnquiry, plan: await planTo(linked, y) }));
    const joinedAlready = await place("reach after, a proposal already joined");
    const z = named("Z", await event(joinedAlready, "Z")), planned = named("Y", await event(joinedAlready, "Y"));
    const openEnquiry = named("enquiry", await enquiry(joinedAlready, { replied: true }));
    const joinedProposal = named("proposal", await proposal(joinedAlready, { enquiryId: openEnquiry, plan: await planTo(joinedAlready, planned) }));
    await q("UPDATE proposals SET event_id = $1 WHERE id = $2", [z, joinedProposal]);
    const afterBefore = [await venueEvents(linked.venueId), await venueEvents(joinedAlready.venueId)] as const;

    expect(await runJoin()).toEqual({ joined: 1, events_made: 0, listed: 1, deals_skipped: 0 });
    expect({
      linked: await outcome({ place: linked, records: [["enquiry", "enquiry", linkedEnquiry], ["proposal", "proposal", linkedProposal]] },
        afterBefore[0]),
      joinedAlready: await outcome({ place: joinedAlready, records: [["enquiry", "enquiry", openEnquiry], ["proposal", "proposal", joinedProposal]] },
        afterBefore[1]),
    }).toEqual({
      linked: { made: 0, listed: [["proposal", "paths_disagree", ["X", "Y"]]], count: { proposalsWithoutEvent: 1 }, records: {
        enquiry: { event: "X", join: null }, proposal: { event: null, join: null } } },
      joinedAlready: { made: 0, listed: [], count: {}, records: {
        enquiry: { event: "Z", join: joined("proposal") }, proposal: { event: "Z", join: null } } },
    });
    expect(await runJoin()).toEqual({ joined: 0, events_made: 0, listed: 0, deals_skipped: 0 });
  }, 180_000);

  it("leaves every reach group as it leaves the group written whole, when its records are written in two parts with a run between, or in the reverse order of time but for what a rule picks by age", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    const other = await place("order elsewhere");
    const closedRing = "three withdrawn enquiries, each with a sent proposal under the next one's lost deal";

    /** One copy of a reach group in a venue of its own: its writes made at once up to `cut` and the rest kept for
     *  after a run; its records' times running forward, or backward for the reversed copy. */
    interface Copy {
      readonly label: string;
      readonly how: string;
      readonly place: Place;
      readonly records: Reaching["records"];
      readonly names: ReadonlyMap<string, string>;
      readonly early: ReadonlySet<string>;
      readonly writes: number;
      readonly rest: () => Promise<void>;
    }

    async function copyOf(label: string, shape: Shape, how: "whole" | "reversed" | number): Promise<Copy> {
      const p = await place(`order ${label} ${String(how)}`);
      const names = new Map<string, string>();
      const early = new Set<string>();
      const later: Array<() => Promise<unknown>> = [];
      const cut = typeof how === "number" ? how : Number.POSITIVE_INFINITY;
      let writes = 0, tick = 0;
      const at = (): string => {
        tick += 1;
        return new Date(Date.parse("2026-01-05T09:00:00.000Z") + (how === "reversed" ? -tick : tick) * 60_000).toISOString();
      };
      const write = async (newId: string, text: string, values: readonly unknown[]): Promise<string> => {
        writes += 1;
        if (writes <= cut) {
          await q(text, values);
          early.add(newId);
        } else {
          later.push(() => q(text, values));
        }
        return newId;
      };
      const w: ShapeWriter = {
        event: async (name, deleted = false) => {
          const eventId = randomUUID();
          names.set(eventId, name);
          return write(eventId, "INSERT INTO events (id, venue_id, name, status, deleted_at) VALUES ($1, $2, $3, 'draft', CASE WHEN $4 THEN now() END)",
            [eventId, p.venueId, name, deleted]);
        },
        elsewhere: async (name) => {
          const eventId = randomUUID();
          names.set(eventId, name);
          await q("INSERT INTO events (id, venue_id, name, status) VALUES ($1, $2, $3, 'draft')", [eventId, other.venueId, name]);
          return eventId;
        },
        enquiry: async (input = {}) => {
          const enquiryId = randomUUID(), writtenAt = at();
          return write(enquiryId, `INSERT INTO enquiries (id, venue_id, space_id, state, name, email, event_type, configuration_id, created_at,
              first_response_at, first_response_channel, first_response_recorded_at)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
              CASE WHEN $10 THEN $9::timestamptz END, CASE WHEN $10 THEN 'email' END, CASE WHEN $10 THEN $9::timestamptz END)`,
          [enquiryId, p.venueId, p.room, input.state ?? "under_review", input.name ?? "Fixture enquirer", `${enquiryId}@legacy.invalid`,
            input.eventType === undefined ? "wedding" : input.eventType, input.plan ?? null, writtenAt, input.replied ?? false]);
        },
        hold: async (enquiryId, eventId) => {
          const bookingId = randomUUID();
          const [startsAt, endsAt] = nextDay();
          return write(bookingId, `INSERT INTO bookings (id, venue_id, space_id, event_id, enquiry_id, kind, status, title, starts_at, ends_at)
            VALUES ($1, $2, $3, $4, $5, 'hold', 'active', 'Held date', $6, $7)`, [bookingId, p.venueId, p.room, eventId, enquiryId, startsAt, endsAt]);
        },
        deal: async (input = {}) => {
          const dealId = randomUUID(), stage = input.stage ?? "new", writtenAt = at();
          return write(dealId, `INSERT INTO opportunities (id, venue_id, title, stage, source_enquiry_id, created_at, closed_at)
            VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7 THEN $6::timestamptz END)`,
          [dealId, p.venueId, input.title ?? "Fixture deal", stage, input.enquiryId ?? null, writtenAt, ["won", "lost", "archived"].includes(stage)]);
        },
        proposal: async (input = {}) => {
          const proposalId = randomUUID(), status = input.status ?? "sent", writtenAt = at();
          return write(proposalId, `INSERT INTO proposals (id, venue_id, title, status, sent_at, opportunity_id, enquiry_id, configuration_id,
              created_at, deleted_at)
            VALUES ($1, $2, $3, $4, CASE WHEN $9 THEN $8::timestamptz END, $5, $6, $7, $8, CASE WHEN $10 THEN $8::timestamptz END)`,
          [proposalId, p.venueId, input.title ?? "Fixture proposal", status, input.dealId ?? null, input.enquiryId ?? null, input.plan ?? null,
            writtenAt, ["sent", "changes_requested", "accepted", "declined", "expired"].includes(status), input.deleted ?? false]);
        },
        planTo: async (...eventIds) => {
          const planId = randomUUID();
          await write(planId, "INSERT INTO configurations (id, space_id, venue_id, name, layout_style) VALUES ($1, $2, $3, 'Fixture plan', 'dinner-rounds')",
            [planId, p.room, p.venueId]);
          for (const eventId of eventIds) {
            await write(randomUUID(),
              "INSERT INTO event_configuration_links (event_id, configuration_id, link_type) VALUES ($1, $2, 'source_configuration')", [eventId, planId]);
          }
          return planId;
        },
        depositRequest: async (proposalId, eventId) => {
          const requestId = randomUUID();
          return write(requestId, `INSERT INTO proposal_deposit_requests (id, venue_id, proposal_id, event_id, proposal_version, proposal_version_hash,
              basis, quote_total_minor, amount_minor, currency) VALUES ($1, $2, $3, $4, 1, $5, 'amount', 100000, 25000, 'GBP')`,
          [requestId, p.venueId, proposalId, eventId, "a".repeat(64)]);
        },
      };
      const records = await shape(w);
      for (const [name, , recordId] of records) names.set(recordId, name);
      return { label, how: typeof how === "number" ? `cut after write ${String(how)}` : how, place: p, records, names, early, writes,
        rest: async () => { for (const step of later) await step(); } };
    }

    interface State {
      readonly records: Readonly<Record<string, { readonly event: string | null; readonly join: readonly [string, boolean] | null }>>;
      readonly listed: ReadonlyArray<{ readonly subject: string; readonly reason: string; readonly candidates: readonly string[] }>;
      readonly count: Readonly<Record<string, number>>;
    }

    /** Each record's event (one written by the group by its name, one the join made by the record it was made for)
     *  and join, the open questions, and the count's non-zero numbers; given `written`, of those records only. */
    async function stateOf(c: Copy, written?: ReadonlySet<string>): Promise<State> {
      const madeFor = new Map<string, string>();
      for (const row of (await legacy.query<{ event_id: string; subject_id: string }>(`SELECT event_id, subject_id FROM event_link_joins
          WHERE venue_id = $1 AND event_made AND undone_at IS NULL`, [c.place.venueId])).rows) {
        madeFor.set(row.event_id, `made for ${c.names.get(row.subject_id) ?? "an unnamed record"}`);
      }
      const nameOf = (value: string | null): string | null => (value === null ? null : c.names.get(value) ?? madeFor.get(value) ?? "made");
      const records: Record<string, { event: string | null; join: readonly [string, boolean] | null }> = {};
      for (const [name, kind, recordId] of c.records) {
        if (written !== undefined && !written.has(recordId)) continue;
        records[name] = { event: nameOf(await eventOf(TABLE_OF[kind], recordId)), join: await joinOf(kind, recordId) };
      }
      const listed = (await legacy.query<{ subject_id: string; reason: string; candidate_event_ids: string[] }>(
        `SELECT subject_id, reason, candidate_event_ids FROM event_link_reviews
        WHERE venue_id = $1 AND resolved_at IS NULL AND binding_review_id IS NULL`, [c.place.venueId])).rows
        .map((row) => ({ subject: nameOf(row.subject_id) ?? "", reason: row.reason,
          candidates: row.candidate_event_ids.map((value) => nameOf(value) ?? "").sort() }))
        .sort((x, y) => x.subject.localeCompare(y.subject));
      const count = Object.fromEntries(Object.entries(await readSpineInvariant(drizzle(legacy), c.place.venueId)).filter(([, value]) => value !== 0));
      return { records, listed, count };
    }

    /** A first run on a part of the group settled nothing the whole group's run settles otherwise: each record
     *  written before the cut that it joined, or listed, is joined or listed the same in the whole group's end state. */
    const agreesSoFar = (c: Copy, first: State, whole: State): boolean => c.records.every(([name, , recordId]) => {
      if (!c.early.has(recordId)) return true;
      const now = first.records[name], end = whole.records[name];
      if (now !== undefined && now.event !== null && !isDeepStrictEqual(now, end)) return false;
      const listedNow = first.listed.filter((row) => row.subject === name), listedEnd = whole.listed.filter((row) => row.subject === name);
      return listedNow.length === 0 || isDeepStrictEqual(listedNow, listedEnd);
    });

    // Every group whole, reversed, and cut after each of its writes but the last.
    const copies: Copy[] = [];
    for (const [label, shape] of SHAPES) {
      const whole = await copyOf(label, shape, "whole");
      copies.push(whole, await copyOf(label, shape, "reversed"));
      for (let cut = 1; cut < whole.writes; cut += 1) copies.push(await copyOf(label, shape, cut));
    }
    // The first part is settled by runs until one changes nothing (the migration's own run leaves this many
    // records to the nightly's run), then the rest is written and settled the same way.
    await before.migrateToHead();
    await gatherStatistics();
    const settle = async (when: string): Promise<void> => {
      for (let runs = 1; ; runs += 1) {
        const ran = await runJoin();
        if (ran?.["joined"] === 0 && ran["events_made"] === 0 && ran["listed"] === 0) return;
        if (runs === 6) throw new Error(`Six runs ${when} still changed something`);
      }
    };
    await settle("on the first part");
    // After the runs on any part, and at every end, nothing is left silently (silentIn): no disagreeing link of the
    // join's writing, and no record with no event that nothing accounts for.
    const silent: Record<string, string[]> = {};
    const noteSilent = async (c: Copy, when: string, writtenBefore = 0): Promise<void> => {
      const found = await silentIn(c.place.venueId, (recordId) => c.names.get(recordId) ?? recordId, writtenBefore);
      if (found.length > 0) silent[`${c.label}, ${c.how}, ${when}`] = found;
    };
    // Every copy is read after the first runs: a copy written whole, or reversed, is at its end then; a cut copy
    // holds its first part. Before any run nothing can disagree (the links are not there to be written).
    const disagreeing = async (c: Copy): Promise<number> => (await readSpineInvariant(drizzle(legacy), c.place.venueId)).disagreeingLinks;
    const firstRun = new Map<Copy, State>(), afterFirstRuns = new Map<Copy, number>();
    for (const c of copies) {
      const whole = c.how === "whole" || c.how === "reversed";
      if (!whole) firstRun.set(c, await stateOf(c, c.early));
      await noteSilent(c, whole ? "after the first runs" : "after the runs on its first part");
      afterFirstRuns.set(c, await disagreeing(c));
    }
    for (const c of copies) await c.rest();
    // The one link a group writes itself is a deposit request's event. Written after a run has given its proposal
    // an event, it can name another: the group's own disagreeing link (the API's request takes its proposal's
    // event). What the rest's writes added is read here, before the next runs, which must add none.
    const writtenByTheGroup: Record<string, number> = {}, beforeTheLastRuns = new Map<Copy, number>();
    for (const c of copies) {
      const now = await disagreeing(c);
      beforeTheLastRuns.set(c, now);
      if (now !== afterFirstRuns.get(c)) writtenByTheGroup[`${c.label}, ${c.how}`] = now - (afterFirstRuns.get(c) ?? 0);
    }
    await settle("after the rest was written");
    for (const c of copies) await noteSilent(c, "at its end", beforeTheLastRuns.get(c) ?? 0);

    // Where a rule picks the older record, the reversed copy picks the other one, and ends as written here.
    const byAge: Readonly<Record<string, State>> = {
      // Of two open deals for one event, the older joins it and the newer is listed.
      "a second open deal reaches an event through its proposal": {
        records: { enquiry: { event: "Y", join: ["enquiry_bookings", false] }, "first deal": { event: null, join: null },
          "second deal": { event: "Y", join: ["proposal", false] }, proposal: { event: "Y", join: ["deal", false] } },
        listed: [{ subject: "first deal", reason: "second_open_deal", candidates: ["Y"] }],
        count: { openDealsWithoutEvent: 1 } },
      // Of two enquiries that wait on each other's deal, the older is made an event.
      "two worked enquiries, each with a proposal under the other's deal": {
        records: { first: { event: "made for second", join: ["proposal", false] },
          second: { event: "made for second", join: ["new_event", true] }, "first deal": { event: null, join: null },
          "second deal": { event: "made for second", join: ["enquiry", false] },
          "first's proposal": { event: "made for second", join: ["deal", false] }, "second's proposal": { event: null, join: null } },
        listed: [{ subject: "first deal", reason: "second_open_deal", candidates: ["made for second"] }],
        count: { openDealsWithoutEvent: 1, proposalsWithoutEvent: 1 } },
      // In a ring of three none of whose members step 1 can make, the cycle round makes an event for each proposal's
      // enquiry it reads before the enquiry it waits on has one, oldest proposal first: reversed, for C and then A,
      // and B joins C's. A's and B's deals are listed, not joined beside the proposals under them.
      [closedRing]: {
        records: { A: { event: "made for A", join: ["new_event", true] }, B: { event: "made for C", join: ["proposal", false] },
          C: { event: "made for C", join: ["new_event", true] }, "deal A": { event: null, join: null },
          "deal B": { event: null, join: null }, "deal C": { event: "made for C", join: ["enquiry", false] },
          "A>B": { event: "made for A", join: ["enquiry", false] }, "B>C": { event: "made for C", join: ["deal", false] },
          "C>A": { event: "made for C", join: ["enquiry", false] } },
        listed: [{ subject: "deal A", reason: "paths_disagree", candidates: ["made for A", "made for C"] },
          { subject: "deal B", reason: "paths_disagree", candidates: ["made for A", "made for C"] }],
        count: {} },
    };
    // Where a run between two parts changes what is left although it settled no record otherwise: a ring. Written
    // whole, the ring of three ends in two events (A's and B's) with two deals listed. With every record but the
    // last two proposals written first, the first run makes A's event as the whole does; B and C then meet a ring
    // that already has an event, and all nine records join it: one event, nothing listed.
    const inParts: Readonly<Record<string, State>> = {
      [`${closedRing}, cut after write 7`]: {
        records: { A: { event: "made for A", join: ["new_event", true] }, B: { event: "made for A", join: ["proposal", false] },
          C: { event: "made for A", join: ["proposal", false] }, "deal A": { event: "made for A", join: ["enquiry", false] },
          "deal B": { event: "made for A", join: ["enquiry", false] }, "deal C": { event: "made for A", join: ["enquiry", false] },
          "A>B": { event: "made for A", join: ["enquiry", false] }, "B>C": { event: "made for A", join: ["deal", false] },
          "C>A": { event: "made for A", join: ["deal", false] } },
        listed: [], count: {} },
    };
    const differences: Record<string, { readonly expected: State; readonly copy: State }> = {};
    const coverage: Record<string, { cuts: number; compared: number }> = {};
    const comparedCopies: Record<string, string[]> = {};
    const pickedByAge: string[] = [], endedOtherwiseInParts: string[] = [];
    for (const [label] of SHAPES) {
      const mine = copies.filter((c) => c.label === label);
      const whole = mine.find((c) => c.how === "whole");
      if (whole === undefined) throw new Error(`No whole copy of ${label}`);
      const end = await stateOf(whole);
      const tally = { cuts: 0, compared: 0 };
      for (const c of mine) {
        if (c === whole) continue;
        const first = firstRun.get(c);
        if (first !== undefined) {
          tally.cuts += 1;
          if (!agreesSoFar(c, first, end)) continue;
        }
        tally.compared += 1;
        (comparedCopies[label] ??= []).push(c.how);
        const state = await stateOf(c);
        const aged = c.how === "reversed" ? byAge[label] : undefined;
        if (aged !== undefined) pickedByAge.push(`${label}: ${isDeepStrictEqual(aged, end) ? "as in time order" : "the other picked"}`);
        const parted = inParts[`${label}, ${c.how}`];
        if (parted !== undefined) endedOtherwiseInParts.push(`${label}, ${c.how}: ${isDeepStrictEqual(parted, end) ? "as whole" : "otherwise than whole"}`);
        const expected = aged ?? parted ?? end;
        if (!isDeepStrictEqual(state, expected)) differences[`${label}, ${c.how}`] = { expected, copy: state };
      }
      coverage[label] = tally;
    }
    console.log(`order independence: ${JSON.stringify(coverage)}`);
    console.log(`order independence, the copies compared: ${JSON.stringify(comparedCopies)}`);
    // Every copy compared ends as written here, and the runs left nothing silently, in any copy, compared or not.
    expect({ differences, silent }).toEqual({ differences: {}, silent: {} });
    // The disagreeing links the groups wrote themselves: a deposit request written, naming its own event, after a
    // run had given its proposal one (its enquiry's new event, its plan's, its deal's new one).
    expect(writtenByTheGroup).toEqual({
      "open enquiry, its proposal's deposit request names an event, cut after write 3": 1,
      "a deposit request in one event, the plan in another, cut after write 5": 1,
      "a proposal under a deal whose other proposal's deposit request names an event, cut after write 3": 1,
    });
    // Each pick by age was met, and it differs from the group written in time order.
    expect(pickedByAge.sort()).toEqual(Object.keys(byAge).map((label) => `${label}: the other picked`).sort());
    // Each cut pinned as ending otherwise than whole was compared (its first run settled no record otherwise), and it does.
    expect(endedOtherwiseInParts.sort()).toEqual(Object.keys(inParts).map((key) => `${key}: otherwise than whole`).sort());
    // Every group's reversed copy was compared, and so was at least one cut of every group but one: the group whose
    // first write is a worked enquiry with nothing else of its own, which any first part makes an event while the
    // whole joins it elsewhere, so no cut of it can be compared; its twin written the other way round has them.
    const noComparableCut = "a proposal under a deal that never gets an event, and another's under its enquiry's open deal (second written first)";
    for (const [label, tally] of Object.entries(coverage)) {
      expect([label, tally.compared >= (label === noComparableCut ? 1 : 2)]).toEqual([label, true]);
    }
    expect(coverage[noComparableCut]).toEqual({ cuts: 5, compared: 1 });
  }, 600_000);

  // -- Rings: enquiries that wait on each other's deals ---------------------------------------------------------
  // A proposal of one enquiry under another enquiry's deal makes the first wait on that deal. A family below is a
  // few enquiries named by a letter, each with at most one deal, and proposals written "A>B": a proposal of A's
  // under B's deal. A row is one family in one order of age ("ages C<A<B": C is the oldest); an enquiry's deal and
  // its proposals take its place in that order among the deals and among the proposals, whatever order the records
  // are written in. Every row is in a venue of its own, and the rows of a case are settled by the same runs: a
  // row's outcome is pinned in that company (the reach groups say what a venue of its own does and does not give).

  interface RingFamily {
    readonly family: string;
    /** The enquiries, in the order they are written; every one has had a reply. */
    readonly enquiries: readonly string[];
    /** Those that are withdrawn (the others are under review). */
    readonly withdrawn?: readonly string[];
    /** Those with a deal, at `dealStage` (qualified unless given). */
    readonly deals: readonly string[];
    readonly dealStage?: string;
    /** Lost deals of no enquiry, written first: deals that never get an event. */
    readonly deadDeals?: readonly string[];
    /** "A>B": a proposal of A's under B's deal, at `proposalStatus` (sent unless given). */
    readonly proposals: readonly string[];
    readonly proposalStatus?: string;
  }
  const AB = ["A", "B"], ABC = ["A", "B", "C"], ABCD = ["A", "B", "C", "D"];
  const RING_OF_TWO = ["A>B", "B>A"], RING_OF_THREE = ["A>B", "B>C", "C>A"];
  const ringOfThreeLostDeals: RingFamily = { family: "ring of three, lost deals", enquiries: ABC, deals: ABC, dealStage: "lost",
    proposals: RING_OF_THREE };
  const allClosedRingOfThreeLostDeals: RingFamily = { family: "all-closed ring of three, lost deals", enquiries: ABC, withdrawn: ABC,
    deals: ABC, dealStage: "lost", proposals: RING_OF_THREE };
  const ringOfTwo: RingFamily = { family: "ring of two", enquiries: AB, deals: AB, proposals: RING_OF_TWO };
  const ringOfThree: RingFamily = { family: "ring of three", enquiries: ABC, deals: ABC, proposals: RING_OF_THREE };
  const ringWithAWaiter: RingFamily = { family: "ring of two with a waiter", enquiries: ["A", "B", "T"], deals: AB,
    proposals: [...RING_OF_TWO, "T>A"] };
  const tailOfATail: RingFamily = { family: "tail of a tail", enquiries: ["A", "B", "T", "U"], deals: ["A", "B", "T"],
    proposals: [...RING_OF_TWO, "T>A", "U>T"] };
  /** Every family, in the order its rows are written. */
  const RING_FAMILIES: readonly RingFamily[] = [
    ringOfThree,
    ringWithAWaiter,
    tailOfATail,
    // A, on a ring with B, has a second proposal under C's deal; C is on a ring with D.
    { family: "two rings, one waiting on the other's deals", enquiries: ABCD, deals: ABCD, proposals: [...RING_OF_TWO, "C>D", "D>C", "A>C"] },
    // Rings none of whose members step 1 can make (every enquiry withdrawn).
    { family: "all-closed ring, open deals", enquiries: AB, withdrawn: AB, deals: AB, proposals: RING_OF_TWO },
    { family: "all-closed ring, lost deals", enquiries: AB, withdrawn: AB, deals: AB, dealStage: "lost", proposals: RING_OF_TWO },
    { family: "all-closed ring, lost deals, declined proposals", enquiries: AB, withdrawn: AB, deals: AB, dealStage: "lost",
      proposals: RING_OF_TWO, proposalStatus: "declined" },
    ringOfTwo,
    { family: "all-closed ring of three, open deals", enquiries: ABC, withdrawn: ABC, deals: ABC, proposals: RING_OF_THREE },
    allClosedRingOfThreeLostDeals,
    { family: "all-closed ring of three, lost deals, declined proposals", enquiries: ABC, withdrawn: ABC, deals: ABC, dealStage: "lost",
      proposals: RING_OF_THREE, proposalStatus: "declined" },
    { family: "ring of three, A withdrawn", enquiries: ABC, withdrawn: ["A"], deals: ABC, proposals: RING_OF_THREE },
    { family: "ring of four", enquiries: ABCD, deals: ABCD, proposals: ["A>B", "B>C", "C>D", "D>A"] },
    { family: "ring of two, lost deals", enquiries: AB, deals: AB, dealStage: "lost", proposals: RING_OF_TWO },
    ringOfThreeLostDeals,
    // Y waits only on Z's deal, a lost deal of no enquiry; A, on a ring with B, also waits on Y's deal.
    { family: "ring of two, A also waiting on Y, which waits on a deal that never gets an event", enquiries: ["A", "B", "Y"],
      deals: ["A", "B", "Y"], deadDeals: ["Z"], proposals: [...RING_OF_TWO, "A>Y", "Y>Z"] },
  ];

  const everyOrder = (names: readonly string[]): string[][] => (names.length <= 1 ? [[...names]]
    : names.flatMap((name, at) => everyOrder([...names.slice(0, at), ...names.slice(at + 1)]).map((rest) => [name, ...rest])));
  const ringLabel = (family: RingFamily, ages: readonly string[]): string => `${family.family}, ages ${ages.join("<")}`;

  /** A record as it is shown in a row, and what a row is read from: its venue, its records in the order they are
   *  shown, and a name for each record (and for each event the row itself wrote). */
  interface ToldRecord { readonly name: string; readonly kind: Kind; readonly id: string }
  interface Told { readonly place: Place; readonly shown: readonly ToldRecord[]; readonly names: ReadonlyMap<string, string> }
  interface RingRecord extends ToldRecord { readonly write: () => Promise<unknown> }
  interface RingCopy {
    readonly label: string;
    readonly place: Place;
    /** In the order they are written. */
    readonly records: readonly RingRecord[];
    /** In one order however they were written: each enquiry and then its deal, the proposals last. */
    readonly shown: readonly RingRecord[];
    readonly names: ReadonlyMap<string, string>;
  }

  /** One row's records in a venue of its own, not yet written. They are written dead deals first; then each enquiry
   *  with its deal ("paired"), or the enquiries and then the deals ("grouped"); then the proposals. */
  async function ringCopy(family: RingFamily, ages: readonly string[], how: string, order: "paired" | "grouped"): Promise<RingCopy> {
    const label = ringLabel(family, ages);
    const p = await place(`${label}, ${how}`);
    const at = (hour: number, minute: number): string => new Date(Date.UTC(2026, 0, 5, hour, minute)).toISOString();
    const rank = (name: string): number => ages.indexOf(name);
    const names = new Map<string, string>();
    const record = (name: string, kind: Kind, text: string, values: (recordId: string) => readonly unknown[]): RingRecord => {
      const recordId = randomUUID();
      names.set(recordId, name);
      return { name, kind, id: recordId, write: () => q(text, values(recordId)) };
    };
    const dealText = `INSERT INTO opportunities (id, venue_id, title, stage, source_enquiry_id, created_at, closed_at)
      VALUES ($1, $2, 'TEST ONLY deal', $3, $4, $5, CASE WHEN $6 THEN $5::timestamptz END)`;
    const closed = (stage: string): boolean => ["won", "lost", "archived"].includes(stage);
    const enquiries = new Map(family.enquiries.map((name) => [name, record(name, "enquiry", `INSERT INTO enquiries (id, venue_id, space_id,
        state, name, email, event_type, created_at, first_response_at, first_response_channel, first_response_recorded_at)
      VALUES ($1, $2, $3, $4, 'TEST ONLY enquirer', $5, 'wedding', $6, $6, 'email', $6)`,
    (recordId) => [recordId, p.venueId, p.room, family.withdrawn?.includes(name) === true ? "withdrawn" : "under_review",
      `${recordId}@legacy.invalid`, at(9, rank(name))])] as const));
    const dead = (family.deadDeals ?? []).map((name) => [name, record(`deal ${name}`, "opportunity", dealText,
      (recordId) => [recordId, p.venueId, "lost", null, at(8, 0), true])] as const);
    const stage = family.dealStage ?? "qualified";
    const deals = new Map(family.deals.map((name) => [name, record(`deal ${name}`, "opportunity", dealText,
      (recordId) => [recordId, p.venueId, stage, enquiries.get(name)?.id ?? null, at(10, rank(name)), closed(stage)])] as const));
    const dealOf = new Map([...dead, ...deals].map(([name, row]) => [name, row.id] as const));
    const written = new Map<string, number>();
    const proposals = family.proposals.map((name) => {
      const [owner, under] = name.split(">");
      const ownerId = owner === undefined ? undefined : enquiries.get(owner)?.id;
      const dealId = under === undefined ? undefined : dealOf.get(under);
      if (owner === undefined || ownerId === undefined || dealId === undefined) throw new Error(`The family's proposal ${name} names no enquiry or deal`);
      const nth = written.get(owner) ?? 0;
      written.set(owner, nth + 1);
      return record(name, "proposal", `INSERT INTO proposals (id, venue_id, title, status, sent_at, opportunity_id, enquiry_id, created_at)
        VALUES ($1, $2, 'TEST ONLY proposal', $3, $4, $5, $6, $4)`,
      (recordId) => [recordId, p.venueId, family.proposalStatus ?? "sent", at(11, rank(owner) * 5 + nth), dealId, ownerId]);
    });
    const present = (row: RingRecord | undefined): RingRecord[] => (row === undefined ? [] : [row]);
    const paired = family.enquiries.flatMap((name) => [...present(enquiries.get(name)), ...present(deals.get(name))]);
    const first = order === "paired" ? paired
      : [...family.enquiries.flatMap((name) => present(enquiries.get(name))), ...family.enquiries.flatMap((name) => present(deals.get(name)))];
    const lost = dead.map(([, row]) => row);
    return { label, place: p, records: [...lost, ...first, ...proposals], shown: [...lost, ...paired, ...proposals], names };
  }

  /** What the join left of a row: the records events were made for; each record's event (one the join made is named
   *  by the record it was made for, one the row wrote by its own name) and the path of its join, or "-"; the open
   *  questions; and the count's numbers that are not zero. */
  interface RingState {
    readonly made: readonly string[];
    readonly records: Readonly<Record<string, string>>;
    readonly listed: ReadonlyArray<{ readonly subject: string; readonly reason: string; readonly candidates: readonly string[] }>;
    readonly count: Readonly<Record<string, number>>;
  }

  /** Read for the records in `written` only, when given. */
  async function ringState(c: Told, written?: ReadonlySet<string>): Promise<RingState> {
    const madeFor = new Map<string, string>();
    for (const row of (await legacy.query<{ event_id: string; subject_id: string }>(`SELECT event_id, subject_id FROM event_link_joins
        WHERE venue_id = $1 AND event_made AND undone_at IS NULL`, [c.place.venueId])).rows) {
      madeFor.set(row.event_id, c.names.get(row.subject_id) ?? "?");
    }
    const eventName = (eventId: string): string => madeFor.get(eventId) ?? c.names.get(eventId) ?? "?";
    const records: Record<string, string> = {};
    for (const row of c.shown) {
      if (written !== undefined && !written.has(row.id)) continue;
      const eventId = await eventOf(TABLE_OF[row.kind], row.id);
      records[row.name] = eventId === null ? "-" : `${eventName(eventId)} ${(await joinOf(row.kind, row.id))?.[0] ?? "?"}`;
    }
    const listed = (await legacy.query<{ subject_id: string; reason: string; candidate_event_ids: string[] }>(
      `SELECT subject_id, reason, candidate_event_ids FROM event_link_reviews
      WHERE venue_id = $1 AND resolved_at IS NULL AND binding_review_id IS NULL`, [c.place.venueId])).rows
      .map((row) => ({ subject: c.names.get(row.subject_id) ?? "?", reason: row.reason,
        candidates: row.candidate_event_ids.map(eventName).sort() }))
      .sort((x, y) => (x.subject < y.subject ? -1 : x.subject > y.subject ? 1 : 0));
    const count = Object.fromEntries(Object.entries(await readSpineInvariant(drizzle(legacy), c.place.venueId)).filter(([, value]) => value !== 0));
    return { made: [...new Set(madeFor.values())].sort(), records, listed, count };
  }

  /** A row's state as one line: "made A, B | A=A new_event, deal A=A enquiry, ... | listed A>B paths_disagree (A, B) | count ...". */
  const ringLine = (s: RingState): string => [
    `made ${s.made.join(", ") || "none"}`,
    Object.entries(s.records).map(([name, where]) => `${name}=${where}`).join(", "),
    `listed ${s.listed.map((row) => `${row.subject} ${row.reason} (${row.candidates.join(", ")})`).join(", ") || "none"}`,
    `count ${Object.entries(s.count).map(([name, value]) => `${name} ${String(value)}`).join(", ") || "zero"}`,
  ].join(" | ");

  /** Runs of the join, as the nightly makes them, until one changes nothing; how many it took, that one included.
   *  A run over every row a case wrote is one statement, so each is given two minutes in place of the pool's thirty
   *  seconds: on a busy machine one run over every ring row has passed thirty. */
  async function settleRings(when: string): Promise<number> {
    const client = await legacy.connect();
    try {
      await client.query("SET statement_timeout = '120s'");
      for (let runs = 1; ; runs += 1) {
        const ran = (await client.query<Row>("SELECT * FROM spine_join_old_records()")).rows[0];
        if (ran?.["joined"] === 0 && ran["events_made"] === 0 && ran["listed"] === 0 && ran["deals_skipped"] === 0) return runs;
        if (runs === 14) throw new Error(`Fourteen runs ${when} still changed something`);
      }
    } finally {
      // The pool's own limit again before the connection goes back to it; one that cannot be reset is closed.
      const reset = await client.query("RESET statement_timeout").then(() => true, () => false);
      client.release(!reset);
    }
  }

  /** Every row, as the join leaves it once runs change nothing more: one line a row (ringLine). An event is named by
   *  the record it was made for. */
  const RING_ROWS: Readonly<Record<string, string>> = {
    "ring of three, ages A<B<C":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=-, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), deal C second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of three, ages A<C<B":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=-, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), deal C second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of three, ages B<A<C":
      "made B, C | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, A>B=B deal, B>C=-, C>A=- | listed B>C paths_disagree (B, C), deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of three, ages B<C<A":
      "made B, C | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, A>B=B deal, B>C=-, C>A=- | listed B>C paths_disagree (B, C), deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of three, ages C<A<B":
      "made A, C | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, A>B=-, B>C=C deal, C>A=- | listed C>A paths_disagree (A, C), deal B second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of three, ages C<B<A":
      "made A, C | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, A>B=-, B>C=C deal, C>A=- | listed C>A paths_disagree (A, C), deal B second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of two with a waiter, ages A<B<T":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, A>B=-, B>A=A deal, T>A=A deal | listed deal B second_open_deal (A) | count proposalsWithoutEvent 1, openDealsWithoutEvent 1",
    "ring of two with a waiter, ages A<T<B":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, A>B=-, B>A=A deal, T>A=A deal | listed deal B second_open_deal (A) | count proposalsWithoutEvent 1, openDealsWithoutEvent 1",
    "ring of two with a waiter, ages B<A<T":
      "made B, T | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, T=T new_event, A>B=B deal, B>A=-, T>A=- | listed deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of two with a waiter, ages B<T<A":
      "made B, T | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, T=T new_event, A>B=B deal, B>A=-, T>A=- | listed deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of two with a waiter, ages T<A<B":
      "made A, T | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=T new_event, A>B=-, B>A=A deal, T>A=- | listed T>A paths_disagree (A, T), deal B second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of two with a waiter, ages T<B<A":
      "made B, T | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, T=T new_event, A>B=B deal, B>A=-, T>A=- | listed deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "tail of a tail, ages A<B<T<U":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages A<B<U<T":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages A<T<B<U":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages A<T<U<B":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages A<U<B<T":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages A<U<T<B":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages B<A<T<U":
      "made B, T | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, T=T new_event, deal T=T enquiry, U=T proposal, A>B=B deal, B>A=-, T>A=-, U>T=T deal | listed deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "tail of a tail, ages B<A<U<T":
      "made B, T, U | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, T=T new_event, deal T=T enquiry, U=U new_event, A>B=B deal, B>A=-, T>A=-, U>T=- | listed U>T paths_disagree (T, U), deal A second_open_deal (B) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "tail of a tail, ages B<T<A<U":
      "made B, T | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, T=T new_event, deal T=T enquiry, U=T proposal, A>B=B deal, B>A=-, T>A=-, U>T=T deal | listed deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "tail of a tail, ages B<T<U<A":
      "made B, T | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, T=T new_event, deal T=T enquiry, U=T proposal, A>B=B deal, B>A=-, T>A=-, U>T=T deal | listed deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "tail of a tail, ages B<U<A<T":
      "made B, T, U | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, T=T new_event, deal T=T enquiry, U=U new_event, A>B=B deal, B>A=-, T>A=-, U>T=- | listed U>T paths_disagree (T, U), deal A second_open_deal (B) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "tail of a tail, ages B<U<T<A":
      "made B, T, U | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, T=T new_event, deal T=T enquiry, U=U new_event, A>B=B deal, B>A=-, T>A=-, U>T=- | listed U>T paths_disagree (T, U), deal A second_open_deal (B) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "tail of a tail, ages T<A<B<U":
      "made A, T | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=T new_event, deal T=T enquiry, U=T proposal, A>B=-, B>A=A deal, T>A=-, U>T=T deal | listed T>A paths_disagree (A, T), deal B second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "tail of a tail, ages T<A<U<B":
      "made A, T | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=T new_event, deal T=T enquiry, U=T proposal, A>B=-, B>A=A deal, T>A=-, U>T=T deal | listed T>A paths_disagree (A, T), deal B second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "tail of a tail, ages T<B<A<U":
      "made B, T | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, T=T new_event, deal T=T enquiry, U=T proposal, A>B=B deal, B>A=-, T>A=-, U>T=T deal | listed deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "tail of a tail, ages T<B<U<A":
      "made B, T | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, T=T new_event, deal T=T enquiry, U=T proposal, A>B=B deal, B>A=-, T>A=-, U>T=T deal | listed deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "tail of a tail, ages T<U<A<B":
      "made A, T | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=T new_event, deal T=T enquiry, U=T proposal, A>B=-, B>A=A deal, T>A=-, U>T=T deal | listed T>A paths_disagree (A, T), deal B second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "tail of a tail, ages T<U<B<A":
      "made B, T | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, T=T new_event, deal T=T enquiry, U=T proposal, A>B=B deal, B>A=-, T>A=-, U>T=T deal | listed deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "tail of a tail, ages U<A<B<T":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages U<A<T<B":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages U<B<A<T":
      "made B, T, U | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, T=T new_event, deal T=T enquiry, U=U new_event, A>B=B deal, B>A=-, T>A=-, U>T=- | listed U>T paths_disagree (T, U), deal A second_open_deal (B) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "tail of a tail, ages U<B<T<A":
      "made B, T, U | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, T=T new_event, deal T=T enquiry, U=U new_event, A>B=B deal, B>A=-, T>A=-, U>T=- | listed U>T paths_disagree (T, U), deal A second_open_deal (B) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "tail of a tail, ages U<T<A<B":
      "made A, T, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=T new_event, deal T=T enquiry, U=U new_event, A>B=-, B>A=A deal, T>A=-, U>T=- | listed T>A paths_disagree (A, T), U>T paths_disagree (T, U), deal B second_open_deal (A) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "tail of a tail, ages U<T<B<A":
      "made B, T, U | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, T=T new_event, deal T=T enquiry, U=U new_event, A>B=B deal, B>A=-, T>A=-, U>T=- | listed U>T paths_disagree (T, U), deal A second_open_deal (B) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "two rings, one waiting on the other's deals, ages A<B<C<D":
      "made A, C | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, C=C new_event, deal C=C enquiry, D=C proposal, deal D=-, A>B=-, B>A=A deal, C>D=-, D>C=C deal, A>C=- | listed A>C paths_disagree (A, C), deal B second_open_deal (A), deal D second_open_deal (C) | count proposalsWithoutEvent 3, openDealsWithoutEvent 2",
    "two rings, one waiting on the other's deals, ages A<B<D<C":
      "made A, D | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=-, B>A=A deal, C>D=D deal, D>C=-, A>C=- | listed deal B second_open_deal (A), deal C second_open_deal (D) | count proposalsWithoutEvent 3, openDealsWithoutEvent 2",
    "two rings, one waiting on the other's deals, ages A<C<B<D":
      "made A, C | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, C=C new_event, deal C=C enquiry, D=C proposal, deal D=-, A>B=-, B>A=A deal, C>D=-, D>C=C deal, A>C=- | listed A>C paths_disagree (A, C), deal B second_open_deal (A), deal D second_open_deal (C) | count proposalsWithoutEvent 3, openDealsWithoutEvent 2",
    "two rings, one waiting on the other's deals, ages A<C<D<B":
      "made A, C | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, C=C new_event, deal C=C enquiry, D=C proposal, deal D=-, A>B=-, B>A=A deal, C>D=-, D>C=C deal, A>C=- | listed A>C paths_disagree (A, C), deal B second_open_deal (A), deal D second_open_deal (C) | count proposalsWithoutEvent 3, openDealsWithoutEvent 2",
    "two rings, one waiting on the other's deals, ages A<D<B<C":
      "made A, D | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=-, B>A=A deal, C>D=D deal, D>C=-, A>C=- | listed deal B second_open_deal (A), deal C second_open_deal (D) | count proposalsWithoutEvent 3, openDealsWithoutEvent 2",
    "two rings, one waiting on the other's deals, ages A<D<C<B":
      "made A, D | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=-, B>A=A deal, C>D=D deal, D>C=-, A>C=- | listed deal B second_open_deal (A), deal C second_open_deal (D) | count proposalsWithoutEvent 3, openDealsWithoutEvent 2",
    "two rings, one waiting on the other's deals, ages B<A<C<D":
      "made B, C | A=-, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, D=C proposal, deal D=-, A>B=B deal, B>A=-, C>D=-, D>C=C deal, A>C=C deal | listed A reaches_many_events (B, C), deal D second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2, workedEnquiriesWithoutEvent 1",
    "two rings, one waiting on the other's deals, ages B<A<D<C":
      "made B, D | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=B deal, B>A=-, C>D=D deal, D>C=-, A>C=- | listed deal A second_open_deal (B), deal C second_open_deal (D) | count proposalsWithoutEvent 3, openDealsWithoutEvent 2",
    "two rings, one waiting on the other's deals, ages B<C<A<D":
      "made B, C | A=-, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, D=C proposal, deal D=-, A>B=B deal, B>A=-, C>D=-, D>C=C deal, A>C=C deal | listed A reaches_many_events (B, C), deal D second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2, workedEnquiriesWithoutEvent 1",
    "two rings, one waiting on the other's deals, ages B<C<D<A":
      "made B, C | A=-, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, D=C proposal, deal D=-, A>B=B deal, B>A=-, C>D=-, D>C=C deal, A>C=C deal | listed A reaches_many_events (B, C), deal D second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2, workedEnquiriesWithoutEvent 1",
    "two rings, one waiting on the other's deals, ages B<D<A<C":
      "made B, D | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=B deal, B>A=-, C>D=D deal, D>C=-, A>C=- | listed deal A second_open_deal (B), deal C second_open_deal (D) | count proposalsWithoutEvent 3, openDealsWithoutEvent 2",
    "two rings, one waiting on the other's deals, ages B<D<C<A":
      "made B, D | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=B deal, B>A=-, C>D=D deal, D>C=-, A>C=- | listed deal A second_open_deal (B), deal C second_open_deal (D) | count proposalsWithoutEvent 3, openDealsWithoutEvent 2",
    "two rings, one waiting on the other's deals, ages C<A<B<D":
      "made B, C | A=-, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, D=C proposal, deal D=-, A>B=B deal, B>A=-, C>D=-, D>C=C deal, A>C=C deal | listed A reaches_many_events (B, C), deal D second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2, workedEnquiriesWithoutEvent 1",
    "two rings, one waiting on the other's deals, ages C<A<D<B":
      "made B, C | A=-, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, D=C proposal, deal D=-, A>B=B deal, B>A=-, C>D=-, D>C=C deal, A>C=C deal | listed A reaches_many_events (B, C), deal D second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2, workedEnquiriesWithoutEvent 1",
    "two rings, one waiting on the other's deals, ages C<B<A<D":
      "made B, C | A=-, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, D=C proposal, deal D=-, A>B=B deal, B>A=-, C>D=-, D>C=C deal, A>C=C deal | listed A reaches_many_events (B, C), deal D second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2, workedEnquiriesWithoutEvent 1",
    "two rings, one waiting on the other's deals, ages C<B<D<A":
      "made B, C | A=-, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, D=C proposal, deal D=-, A>B=B deal, B>A=-, C>D=-, D>C=C deal, A>C=C deal | listed A reaches_many_events (B, C), deal D second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2, workedEnquiriesWithoutEvent 1",
    "two rings, one waiting on the other's deals, ages C<D<A<B":
      "made B, C | A=-, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, D=C proposal, deal D=-, A>B=B deal, B>A=-, C>D=-, D>C=C deal, A>C=C deal | listed A reaches_many_events (B, C), deal D second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2, workedEnquiriesWithoutEvent 1",
    "two rings, one waiting on the other's deals, ages C<D<B<A":
      "made B, C | A=-, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, D=C proposal, deal D=-, A>B=B deal, B>A=-, C>D=-, D>C=C deal, A>C=C deal | listed A reaches_many_events (B, C), deal D second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2, workedEnquiriesWithoutEvent 1",
    "two rings, one waiting on the other's deals, ages D<A<B<C":
      "made A, D | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=-, B>A=A deal, C>D=D deal, D>C=-, A>C=- | listed deal B second_open_deal (A), deal C second_open_deal (D) | count proposalsWithoutEvent 3, openDealsWithoutEvent 2",
    "two rings, one waiting on the other's deals, ages D<A<C<B":
      "made A, D | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=-, B>A=A deal, C>D=D deal, D>C=-, A>C=- | listed deal B second_open_deal (A), deal C second_open_deal (D) | count proposalsWithoutEvent 3, openDealsWithoutEvent 2",
    "two rings, one waiting on the other's deals, ages D<B<A<C":
      "made B, D | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=B deal, B>A=-, C>D=D deal, D>C=-, A>C=- | listed deal A second_open_deal (B), deal C second_open_deal (D) | count proposalsWithoutEvent 3, openDealsWithoutEvent 2",
    "two rings, one waiting on the other's deals, ages D<B<C<A":
      "made B, D | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=B deal, B>A=-, C>D=D deal, D>C=-, A>C=- | listed deal A second_open_deal (B), deal C second_open_deal (D) | count proposalsWithoutEvent 3, openDealsWithoutEvent 2",
    "two rings, one waiting on the other's deals, ages D<C<A<B":
      "made A, D | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=-, B>A=A deal, C>D=D deal, D>C=-, A>C=- | listed deal B second_open_deal (A), deal C second_open_deal (D) | count proposalsWithoutEvent 3, openDealsWithoutEvent 2",
    "two rings, one waiting on the other's deals, ages D<C<B<A":
      "made B, D | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=B deal, B>A=-, C>D=D deal, D>C=-, A>C=- | listed deal A second_open_deal (B), deal C second_open_deal (D) | count proposalsWithoutEvent 3, openDealsWithoutEvent 2",
    "all-closed ring, open deals, ages A<B":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, A>B=-, B>A=A deal | listed deal B second_open_deal (A) | count proposalsWithoutEvent 1, openDealsWithoutEvent 1",
    "all-closed ring, open deals, ages B<A":
      "made B | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, A>B=B deal, B>A=- | listed deal A second_open_deal (B) | count proposalsWithoutEvent 1, openDealsWithoutEvent 1",
    "all-closed ring, lost deals, ages A<B":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, A>B=A enquiry, B>A=A deal | listed none | count zero",
    "all-closed ring, lost deals, ages B<A":
      "made B | A=B proposal, deal A=B enquiry, B=B new_event, deal B=B enquiry, A>B=B deal, B>A=B enquiry | listed none | count zero",
    "all-closed ring, lost deals, declined proposals, ages A<B":
      "made none | A=-, deal A=-, B=-, deal B=-, A>B=-, B>A=- | listed none | count zero",
    "all-closed ring, lost deals, declined proposals, ages B<A":
      "made none | A=-, deal A=-, B=-, deal B=-, A>B=-, B>A=- | listed none | count zero",
    "ring of two, ages A<B":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, A>B=-, B>A=A deal | listed deal B second_open_deal (A) | count proposalsWithoutEvent 1, openDealsWithoutEvent 1",
    "ring of two, ages B<A":
      "made B | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, A>B=B deal, B>A=- | listed deal A second_open_deal (B) | count proposalsWithoutEvent 1, openDealsWithoutEvent 1",
    "all-closed ring of three, open deals, ages A<B<C":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=-, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), deal C second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "all-closed ring of three, open deals, ages A<C<B":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=-, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), deal C second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "all-closed ring of three, open deals, ages B<A<C":
      "made B, C | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, A>B=B deal, B>C=-, C>A=- | listed B>C paths_disagree (B, C), deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "all-closed ring of three, open deals, ages B<C<A":
      "made B, C | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, A>B=B deal, B>C=-, C>A=- | listed B>C paths_disagree (B, C), deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "all-closed ring of three, open deals, ages C<A<B":
      "made A, C | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, A>B=-, B>C=C deal, C>A=- | listed C>A paths_disagree (A, C), deal B second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "all-closed ring of three, open deals, ages C<B<A":
      "made A, C | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, A>B=-, B>C=C deal, C>A=- | listed C>A paths_disagree (A, C), deal B second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "all-closed ring of three, lost deals, ages A<B<C":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=-, C=A proposal, deal C=-, A>B=A enquiry, B>C=B enquiry, C>A=A deal | listed deal B paths_disagree (A, B), deal C paths_disagree (A, B) | count zero",
    "all-closed ring of three, lost deals, ages A<C<B":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=-, C=A proposal, deal C=-, A>B=A enquiry, B>C=B enquiry, C>A=A deal | listed deal B paths_disagree (A, B), deal C paths_disagree (A, B) | count zero",
    "all-closed ring of three, lost deals, ages B<A<C":
      "made B, C | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=-, A>B=B deal, B>C=B enquiry, C>A=C enquiry | listed deal A paths_disagree (B, C), deal C paths_disagree (B, C) | count zero",
    "all-closed ring of three, lost deals, ages B<C<A":
      "made B, C | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=-, A>B=B deal, B>C=B enquiry, C>A=C enquiry | listed deal A paths_disagree (B, C), deal C paths_disagree (B, C) | count zero",
    "all-closed ring of three, lost deals, ages C<A<B":
      "made A, C | A=A new_event, deal A=-, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, A>B=A enquiry, B>C=C deal, C>A=C enquiry | listed deal A paths_disagree (A, C), deal B paths_disagree (A, C) | count zero",
    "all-closed ring of three, lost deals, ages C<B<A":
      "made A, C | A=A new_event, deal A=-, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, A>B=A enquiry, B>C=C deal, C>A=C enquiry | listed deal A paths_disagree (A, C), deal B paths_disagree (A, C) | count zero",
    "all-closed ring of three, lost deals, declined proposals, ages A<B<C":
      "made none | A=-, deal A=-, B=-, deal B=-, C=-, deal C=-, A>B=-, B>C=-, C>A=- | listed none | count zero",
    "all-closed ring of three, lost deals, declined proposals, ages A<C<B":
      "made none | A=-, deal A=-, B=-, deal B=-, C=-, deal C=-, A>B=-, B>C=-, C>A=- | listed none | count zero",
    "all-closed ring of three, lost deals, declined proposals, ages B<A<C":
      "made none | A=-, deal A=-, B=-, deal B=-, C=-, deal C=-, A>B=-, B>C=-, C>A=- | listed none | count zero",
    "all-closed ring of three, lost deals, declined proposals, ages B<C<A":
      "made none | A=-, deal A=-, B=-, deal B=-, C=-, deal C=-, A>B=-, B>C=-, C>A=- | listed none | count zero",
    "all-closed ring of three, lost deals, declined proposals, ages C<A<B":
      "made none | A=-, deal A=-, B=-, deal B=-, C=-, deal C=-, A>B=-, B>C=-, C>A=- | listed none | count zero",
    "all-closed ring of three, lost deals, declined proposals, ages C<B<A":
      "made none | A=-, deal A=-, B=-, deal B=-, C=-, deal C=-, A>B=-, B>C=-, C>A=- | listed none | count zero",
    "ring of three, A withdrawn, ages A<B<C":
      "made B, C | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, A>B=B deal, B>C=-, C>A=- | listed B>C paths_disagree (B, C), deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of three, A withdrawn, ages A<C<B":
      "made A, C | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, A>B=-, B>C=C deal, C>A=- | listed C>A paths_disagree (A, C), deal B second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of three, A withdrawn, ages B<A<C":
      "made B, C | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, A>B=B deal, B>C=-, C>A=- | listed B>C paths_disagree (B, C), deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of three, A withdrawn, ages B<C<A":
      "made B, C | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, A>B=B deal, B>C=-, C>A=- | listed B>C paths_disagree (B, C), deal A second_open_deal (B) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of three, A withdrawn, ages C<A<B":
      "made A, C | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, A>B=-, B>C=C deal, C>A=- | listed C>A paths_disagree (A, C), deal B second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of three, A withdrawn, ages C<B<A":
      "made A, C | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, A>B=-, B>C=C deal, C>A=- | listed C>A paths_disagree (A, C), deal B second_open_deal (C) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of four, ages A<B<C<D":
      "made A, B, C | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, D=A proposal, deal D=-, A>B=-, B>C=-, C>D=-, D>A=A deal | listed A>B paths_disagree (A, B), B>C paths_disagree (B, C), deal D second_open_deal (A) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "ring of four, ages A<B<D<C":
      "made A, B, C | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, D=A proposal, deal D=-, A>B=-, B>C=-, C>D=-, D>A=A deal | listed A>B paths_disagree (A, B), B>C paths_disagree (B, C), deal D second_open_deal (A) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "ring of four, ages A<C<B<D":
      "made A, C | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, D=A proposal, deal D=-, A>B=-, B>C=C deal, C>D=-, D>A=A deal | listed deal B second_open_deal (C), deal D second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "ring of four, ages A<C<D<B":
      "made A, C | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, D=A proposal, deal D=-, A>B=-, B>C=C deal, C>D=-, D>A=A deal | listed deal B second_open_deal (C), deal D second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "ring of four, ages A<D<B<C":
      "made A, B, C | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, D=A proposal, deal D=-, A>B=-, B>C=-, C>D=-, D>A=A deal | listed A>B paths_disagree (A, B), B>C paths_disagree (B, C), deal D second_open_deal (A) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "ring of four, ages A<D<C<B":
      "made A, C | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, D=A proposal, deal D=-, A>B=-, B>C=C deal, C>D=-, D>A=A deal | listed deal B second_open_deal (C), deal D second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "ring of four, ages B<A<C<D":
      "made B, C, D | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, D=D new_event, deal D=D enquiry, A>B=B deal, B>C=-, C>D=-, D>A=- | listed B>C paths_disagree (B, C), C>D paths_disagree (C, D), deal A second_open_deal (B) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "ring of four, ages B<A<D<C":
      "made B, D | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=B deal, B>C=-, C>D=D deal, D>A=- | listed deal A second_open_deal (B), deal C second_open_deal (D) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "ring of four, ages B<C<A<D":
      "made B, C, D | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, D=D new_event, deal D=D enquiry, A>B=B deal, B>C=-, C>D=-, D>A=- | listed B>C paths_disagree (B, C), C>D paths_disagree (C, D), deal A second_open_deal (B) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "ring of four, ages B<C<D<A":
      "made B, C, D | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, D=D new_event, deal D=D enquiry, A>B=B deal, B>C=-, C>D=-, D>A=- | listed B>C paths_disagree (B, C), C>D paths_disagree (C, D), deal A second_open_deal (B) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "ring of four, ages B<D<A<C":
      "made B, D | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=B deal, B>C=-, C>D=D deal, D>A=- | listed deal A second_open_deal (B), deal C second_open_deal (D) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "ring of four, ages B<D<C<A":
      "made B, D | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=B deal, B>C=-, C>D=D deal, D>A=- | listed deal A second_open_deal (B), deal C second_open_deal (D) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "ring of four, ages C<A<B<D":
      "made A, C | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, D=A proposal, deal D=-, A>B=-, B>C=C deal, C>D=-, D>A=A deal | listed deal B second_open_deal (C), deal D second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "ring of four, ages C<A<D<B":
      "made A, C | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, D=A proposal, deal D=-, A>B=-, B>C=C deal, C>D=-, D>A=A deal | listed deal B second_open_deal (C), deal D second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "ring of four, ages C<B<A<D":
      "made A, C | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, D=A proposal, deal D=-, A>B=-, B>C=C deal, C>D=-, D>A=A deal | listed deal B second_open_deal (C), deal D second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "ring of four, ages C<B<D<A":
      "made A, C, D | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, D=D new_event, deal D=D enquiry, A>B=-, B>C=C deal, C>D=-, D>A=- | listed C>D paths_disagree (C, D), D>A paths_disagree (A, D), deal B second_open_deal (C) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "ring of four, ages C<D<A<B":
      "made A, C, D | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, D=D new_event, deal D=D enquiry, A>B=-, B>C=C deal, C>D=-, D>A=- | listed C>D paths_disagree (C, D), D>A paths_disagree (A, D), deal B second_open_deal (C) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "ring of four, ages C<D<B<A":
      "made A, C, D | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, D=D new_event, deal D=D enquiry, A>B=-, B>C=C deal, C>D=-, D>A=- | listed C>D paths_disagree (C, D), D>A paths_disagree (A, D), deal B second_open_deal (C) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "ring of four, ages D<A<B<C":
      "made A, B, D | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=-, B>C=-, C>D=D deal, D>A=- | listed A>B paths_disagree (A, B), D>A paths_disagree (A, D), deal C second_open_deal (D) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "ring of four, ages D<A<C<B":
      "made A, B, D | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=-, B>C=-, C>D=D deal, D>A=- | listed A>B paths_disagree (A, B), D>A paths_disagree (A, D), deal C second_open_deal (D) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "ring of four, ages D<B<A<C":
      "made B, D | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=B deal, B>C=-, C>D=D deal, D>A=- | listed deal A second_open_deal (B), deal C second_open_deal (D) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "ring of four, ages D<B<C<A":
      "made B, D | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=B deal, B>C=-, C>D=D deal, D>A=- | listed deal A second_open_deal (B), deal C second_open_deal (D) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "ring of four, ages D<C<A<B":
      "made A, B, D | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=-, B>C=-, C>D=D deal, D>A=- | listed A>B paths_disagree (A, B), D>A paths_disagree (A, D), deal C second_open_deal (D) | count proposalsWithoutEvent 3, openDealsWithoutEvent 1",
    "ring of four, ages D<C<B<A":
      "made B, D | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=D proposal, deal C=-, D=D new_event, deal D=D enquiry, A>B=B deal, B>C=-, C>D=D deal, D>A=- | listed deal A second_open_deal (B), deal C second_open_deal (D) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "ring of two, lost deals, ages A<B":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, A>B=A enquiry, B>A=A deal | listed none | count zero",
    "ring of two, lost deals, ages B<A":
      "made B | A=B proposal, deal A=B enquiry, B=B new_event, deal B=B enquiry, A>B=B deal, B>A=B enquiry | listed none | count zero",
    "ring of three, lost deals, ages A<B<C":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=-, A>B=-, B>C=B enquiry, C>A=A deal | listed A>B paths_disagree (A, B), deal C paths_disagree (A, B) | count proposalsWithoutEvent 1",
    "ring of three, lost deals, ages A<C<B":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=-, A>B=-, B>C=B enquiry, C>A=A deal | listed A>B paths_disagree (A, B), deal C paths_disagree (A, B) | count proposalsWithoutEvent 1",
    "ring of three, lost deals, ages B<A<C":
      "made B, C | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, A>B=B deal, B>C=-, C>A=C enquiry | listed B>C paths_disagree (B, C), deal A paths_disagree (B, C) | count proposalsWithoutEvent 1",
    "ring of three, lost deals, ages B<C<A":
      "made B, C | A=B proposal, deal A=-, B=B new_event, deal B=B enquiry, C=C new_event, deal C=C enquiry, A>B=B deal, B>C=-, C>A=C enquiry | listed B>C paths_disagree (B, C), deal A paths_disagree (B, C) | count proposalsWithoutEvent 1",
    "ring of three, lost deals, ages C<A<B":
      "made A, C | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, A>B=A enquiry, B>C=C deal, C>A=- | listed C>A paths_disagree (A, C), deal B paths_disagree (A, C) | count proposalsWithoutEvent 1",
    "ring of three, lost deals, ages C<B<A":
      "made A, C | A=A new_event, deal A=A enquiry, B=C proposal, deal B=-, C=C new_event, deal C=C enquiry, A>B=A enquiry, B>C=C deal, C>A=- | listed C>A paths_disagree (A, C), deal B paths_disagree (A, C) | count proposalsWithoutEvent 1",
    "ring of two, A also waiting on Y, which waits on a deal that never gets an event, ages A<B<Y":
      "made B, Y | deal Z=-, A=Y proposal, deal A=-, B=B new_event, deal B=B enquiry, Y=Y new_event, deal Y=Y enquiry, A>B=-, B>A=-, A>Y=Y deal, Y>Z=Y enquiry | listed A>B paths_disagree (B, Y), deal A second_open_deal (Y) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of two, A also waiting on Y, which waits on a deal that never gets an event, ages A<Y<B":
      "made B, Y | deal Z=-, A=Y proposal, deal A=-, B=B new_event, deal B=B enquiry, Y=Y new_event, deal Y=Y enquiry, A>B=-, B>A=-, A>Y=Y deal, Y>Z=Y enquiry | listed A>B paths_disagree (B, Y), deal A second_open_deal (Y) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of two, A also waiting on Y, which waits on a deal that never gets an event, ages B<A<Y":
      "made B, Y | deal Z=-, A=Y proposal, deal A=-, B=B new_event, deal B=B enquiry, Y=Y new_event, deal Y=Y enquiry, A>B=-, B>A=-, A>Y=Y deal, Y>Z=Y enquiry | listed A>B paths_disagree (B, Y), deal A second_open_deal (Y) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of two, A also waiting on Y, which waits on a deal that never gets an event, ages B<Y<A":
      "made B, Y | deal Z=-, A=Y proposal, deal A=-, B=B new_event, deal B=B enquiry, Y=Y new_event, deal Y=Y enquiry, A>B=-, B>A=-, A>Y=Y deal, Y>Z=Y enquiry | listed A>B paths_disagree (B, Y), deal A second_open_deal (Y) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of two, A also waiting on Y, which waits on a deal that never gets an event, ages Y<A<B":
      "made B, Y | deal Z=-, A=Y proposal, deal A=-, B=B new_event, deal B=B enquiry, Y=Y new_event, deal Y=Y enquiry, A>B=-, B>A=-, A>Y=Y deal, Y>Z=Y enquiry | listed A>B paths_disagree (B, Y), deal A second_open_deal (Y) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of two, A also waiting on Y, which waits on a deal that never gets an event, ages Y<B<A":
      "made B, Y | deal Z=-, A=Y proposal, deal A=-, B=B new_event, deal B=B enquiry, Y=Y new_event, deal Y=Y enquiry, A>B=-, B>A=-, A>Y=Y deal, Y>Z=Y enquiry | listed A>B paths_disagree (B, Y), deal A second_open_deal (Y) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
  };

  it("ends every ring of enquiries that wait on each other's deals, in every order of age, as written here: no disagreeing link, and every record with no event accounted for", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    const copies: RingCopy[] = [];
    for (const family of RING_FAMILIES) {
      for (const ages of everyOrder(family.enquiries)) {
        const c = await ringCopy(family, ages, "whole", "paired");
        for (const row of c.records) await row.write();
        copies.push(c);
      }
    }
    // The migration's own run joins the rows when they are at most 250 records, and otherwise leaves them to the
    // nightly's runs; either way runs are then made until one changes nothing.
    await before.migrateToHead();
    await gatherStatistics();
    const runs = await settleRings("on the rows");
    const rows: Record<string, string> = {};
    const silent: Record<string, string[]> = {};
    for (const c of copies) {
      rows[c.label] = ringLine(await ringState(c));
      const found = await silentIn(c.place.venueId, (recordId) => c.names.get(recordId) ?? recordId);
      if (found.length > 0) silent[c.label] = found;
    }
    console.log(`ring rows, settled in ${String(runs)} runs (the last changed nothing): ${JSON.stringify(rows, null, 1)}`);
    // Every row ends as written above, and nothing is left silently (silentIn): no row has a disagreeing link (no
    // row writes a link itself, so each one read is the join's), and every record left with no event is accounted for.
    expect({ rows, silent }).toEqual({ rows: RING_ROWS, silent: {} });
    // Every ring's outcome with a record the rules still owe an event lists something for a person.
    expect(Object.entries(rows).filter(([, line]) => !line.endsWith("count zero") && line.includes("| listed none |")).map(([label]) => label)).toEqual([]);
    expect(await joinsWithoutRecord()).toBe(0);
  }, 600_000);

  /** The cuts of a ring written in two parts that could be compared with the ring written whole (the runs on the
   *  first part settled no record otherwise than the whole row ends) and still ended otherwise: each by its row, the
   *  order of writing ("paired": each enquiry and then its deal; "grouped": the enquiries, then the deals; the
   *  proposals last either way), the cut and what the first part held, with how it ended (ringLine). They were
   *  found by writing every cut of six kinds of ring, in every order of age and both orders of writing. Of the 680
   *  cuts of the four kinds with open deals (of two, of three, with a waiter, with a waiter's waiter), 146 could be
   *  compared and 21 of those ended otherwise; of the 192 cuts of the two rings of three with lost deals, 94 and
   *  22 (those tallies are of a run made once, outside this suite, when the cuts were found). The case below
   *  writes these 43 again. In each, the first run gave one or more members of the ring an event before the ring
   *  closed (two in six of them), and the others then join where they can. */
  const RING_CUTS_OTHERWISE: Readonly<Record<string, string>> = {
    "ring of three, ages C<A<B, paired, cut 1 [A]":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=-, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), deal C second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of three, ages C<A<B, paired, cut 2 [A deal A]":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=-, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), deal C second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of three, ages C<A<B, grouped, cut 1 [A]":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=-, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), deal C second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of three, ages C<B<A, paired, cut 1 [A]":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=-, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), deal C second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of three, ages C<B<A, paired, cut 2 [A deal A]":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=-, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), deal C second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of three, ages C<B<A, grouped, cut 1 [A]":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=-, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), deal C second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 1",
    "ring of two with a waiter, ages T<A<B, paired, cut 1 [A]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, A>B=-, B>A=A deal, T>A=A deal | listed deal B second_open_deal (A) | count proposalsWithoutEvent 1, openDealsWithoutEvent 1",
    "ring of two with a waiter, ages T<A<B, paired, cut 2 [A deal A]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, A>B=-, B>A=A deal, T>A=A deal | listed deal B second_open_deal (A) | count proposalsWithoutEvent 1, openDealsWithoutEvent 1",
    "ring of two with a waiter, ages T<A<B, grouped, cut 1 [A]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, A>B=-, B>A=A deal, T>A=A deal | listed deal B second_open_deal (A) | count proposalsWithoutEvent 1, openDealsWithoutEvent 1",
    "tail of a tail, ages T<A<B<U, paired, cut 1 [A]":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages T<A<B<U, paired, cut 2 [A deal A]":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages T<A<B<U, grouped, cut 1 [A]":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages T<A<U<B, paired, cut 1 [A]":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages T<A<U<B, paired, cut 2 [A deal A]":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages T<A<U<B, grouped, cut 1 [A]":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages T<U<A<B, paired, cut 1 [A]":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages T<U<A<B, paired, cut 2 [A deal A]":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages T<U<A<B, grouped, cut 1 [A]":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages U<T<A<B, paired, cut 1 [A]":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages U<T<A<B, paired, cut 2 [A deal A]":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "tail of a tail, ages U<T<A<B, grouped, cut 1 [A]":
      "made A, U | A=A new_event, deal A=A enquiry, B=A proposal, deal B=-, T=A proposal, deal T=-, U=U new_event, A>B=-, B>A=A deal, T>A=A deal, U>T=- | listed deal B second_open_deal (A), deal T second_open_deal (A) | count proposalsWithoutEvent 2, openDealsWithoutEvent 2",
    "all-closed ring of three, lost deals, ages A<B<C, paired, cut 7 [A deal A B deal B C deal C A>B]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A enquiry, B>C=A deal, C>A=A deal | listed none | count zero",
    "all-closed ring of three, lost deals, ages A<B<C, grouped, cut 7 [A B C deal A deal B deal C A>B]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A enquiry, B>C=A deal, C>A=A deal | listed none | count zero",
    "all-closed ring of three, lost deals, ages A<C<B, paired, cut 7 [A deal A B deal B C deal C A>B]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A enquiry, B>C=A deal, C>A=A deal | listed none | count zero",
    "all-closed ring of three, lost deals, ages A<C<B, grouped, cut 7 [A B C deal A deal B deal C A>B]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A enquiry, B>C=A deal, C>A=A deal | listed none | count zero",
    "ring of three, lost deals, ages A<B<C, paired, cut 1 [A]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A deal, B>C=A deal, C>A=A deal | listed none | count zero",
    "ring of three, lost deals, ages A<B<C, paired, cut 2 [A deal A]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A deal, B>C=A deal, C>A=A deal | listed none | count zero",
    "ring of three, lost deals, ages A<B<C, paired, cut 3 [A deal A B]":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=A enquiry, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), B>C paths_disagree (A, B) | count proposalsWithoutEvent 2",
    "ring of three, lost deals, ages A<B<C, paired, cut 4 [A deal A B deal B]":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=A enquiry, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), B>C paths_disagree (A, B) | count proposalsWithoutEvent 2",
    "ring of three, lost deals, ages A<B<C, grouped, cut 1 [A]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A deal, B>C=A deal, C>A=A deal | listed none | count zero",
    "ring of three, lost deals, ages A<B<C, grouped, cut 2 [A B]":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=A enquiry, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), B>C paths_disagree (A, B) | count proposalsWithoutEvent 2",
    "ring of three, lost deals, ages A<C<B, paired, cut 1 [A]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A deal, B>C=A deal, C>A=A deal | listed none | count zero",
    "ring of three, lost deals, ages A<C<B, paired, cut 2 [A deal A]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A deal, B>C=A deal, C>A=A deal | listed none | count zero",
    "ring of three, lost deals, ages A<C<B, paired, cut 3 [A deal A B]":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=A enquiry, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), B>C paths_disagree (A, B) | count proposalsWithoutEvent 2",
    "ring of three, lost deals, ages A<C<B, paired, cut 4 [A deal A B deal B]":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=A enquiry, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), B>C paths_disagree (A, B) | count proposalsWithoutEvent 2",
    "ring of three, lost deals, ages A<C<B, grouped, cut 1 [A]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A deal, B>C=A deal, C>A=A deal | listed none | count zero",
    "ring of three, lost deals, ages A<C<B, grouped, cut 2 [A B]":
      "made A, B | A=A new_event, deal A=A enquiry, B=B new_event, deal B=B enquiry, C=A proposal, deal C=A enquiry, A>B=-, B>C=-, C>A=A deal | listed A>B paths_disagree (A, B), B>C paths_disagree (A, B) | count proposalsWithoutEvent 2",
    "ring of three, lost deals, ages C<A<B, paired, cut 1 [A]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A deal, B>C=A deal, C>A=A deal | listed none | count zero",
    "ring of three, lost deals, ages C<A<B, paired, cut 2 [A deal A]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A deal, B>C=A deal, C>A=A deal | listed none | count zero",
    "ring of three, lost deals, ages C<A<B, grouped, cut 1 [A]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A deal, B>C=A deal, C>A=A deal | listed none | count zero",
    "ring of three, lost deals, ages C<B<A, paired, cut 1 [A]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A deal, B>C=A deal, C>A=A deal | listed none | count zero",
    "ring of three, lost deals, ages C<B<A, paired, cut 2 [A deal A]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A deal, B>C=A deal, C>A=A deal | listed none | count zero",
    "ring of three, lost deals, ages C<B<A, grouped, cut 1 [A]":
      "made A | A=A new_event, deal A=A enquiry, B=A proposal, deal B=A enquiry, C=A proposal, deal C=A enquiry, A>B=A deal, B>C=A deal, C>A=A deal | listed none | count zero",
  };

  it("ends a ring written in two parts with a run between otherwise than the ring written whole where the first run gave one member an event before the ring closed: each such cut as written here", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    await before.migrateToHead();
    interface Cut { readonly key: string; readonly c: RingCopy; readonly whole: RingCopy; readonly at: number; readonly early: ReadonlySet<string> }
    const wholes = new Map<string, RingCopy>();
    const cuts: Cut[] = [];
    // Each row written whole, once; and each pinned cut of it: its first part now, the rest after the runs.
    for (const key of Object.keys(RING_CUTS_OTHERWISE)) {
      const [, name, aged, order, cut] = /^(.+), ages ([^,]+), (paired|grouped), cut (\d+) \[/u.exec(key) ?? [];
      const family = RING_FAMILIES.find((one) => one.family === name);
      if (family === undefined || aged === undefined || cut === undefined || (order !== "paired" && order !== "grouped")) throw new Error(`No ring row for ${key}`);
      const ages = aged.split("<"), at = Number(cut);
      const written = wholes.get(ringLabel(family, ages)), whole = written ?? await ringCopy(family, ages, "whole", "paired");
      if (written === undefined) {
        for (const row of whole.records) await row.write();
        wholes.set(whole.label, whole);
      }
      const c = await ringCopy(family, ages, `${order} cut ${String(at)}`, order);
      const early = c.records.slice(0, at);
      for (const row of early) await row.write();
      cuts.push({ key, c, whole, at, early: new Set(early.map((row) => row.id)) });
    }
    /** The runs on a first part settled no record otherwise than the whole row ends: each record they joined is
     *  joined the same there, and each they listed is listed there for the same reasons (the reach groups' rule). */
    const settledAsWhole = (first: RingState, end: RingState): boolean => Object.entries(first.records).every(([name, where]) => {
      if (where !== "-" && where !== end.records[name]) return false;
      const reasons = (s: RingState): string[] => s.listed.filter((row) => row.subject === name).map((row) => row.reason);
      return reasons(first).length === 0 || isDeepStrictEqual(reasons(first), reasons(end));
    });
    const silent: Record<string, string[]> = {};
    const noteSilent = async (c: RingCopy, key: string): Promise<void> => {
      const found = await silentIn(c.place.venueId, (recordId) => c.names.get(recordId) ?? recordId);
      if (found.length > 0) silent[key] = found;
    };
    await settleRings("on the first parts");
    const firstStates = new Map<Cut, RingState>();
    for (const cut of cuts) {
      firstStates.set(cut, await ringState(cut.c, cut.early));
      await noteSilent(cut.c, `${cut.key}, after the runs on its first part`);
    }
    for (const cut of cuts) for (const row of cut.c.records.slice(cut.at)) await row.write();
    await settleRings("after the rest was written");
    const ended: Record<string, string> = {}, settledOtherwiseFirst: string[] = [], endedAsWhole: string[] = [], firstParts: string[] = [];
    for (const cut of cuts) {
      const end = await ringState(cut.whole), first = firstStates.get(cut);
      if (first === undefined) throw new Error(`No first state of ${cut.key}`);
      // The first part is what the key says it held, and its runs settled no record otherwise than the whole row ends.
      if (!cut.key.endsWith(`[${cut.c.records.slice(0, cut.at).map((row) => row.name).join(" ")}]`)) firstParts.push(cut.key);
      if (!settledAsWhole(first, end)) settledOtherwiseFirst.push(cut.key);
      ended[cut.key] = ringLine(await ringState(cut.c));
      if (ended[cut.key] === ringLine(end)) endedAsWhole.push(cut.key);
      await noteSilent(cut.c, `${cut.key}, at its end`);
    }
    for (const whole of wholes.values()) await noteSilent(whole, `${whole.label}, whole`);
    expect({ ended, firstParts, settledOtherwiseFirst, endedAsWhole, silent })
      .toEqual({ ended: RING_CUTS_OTHERWISE, firstParts: [], settledOtherwiseFirst: [], endedAsWhole: [], silent: {} });
  }, 600_000);

  // -- A proposal and its deal are never put on two events ---------------------------------------------------

  /** The words of the join's two questions for a deal, and for a proposal, that would end on another event than the other. */
  const DEAL_BESIDE_ITS_PROPOSAL = "A proposal under it is in another event than the one the deal would be given.";
  const DEAL_OF_A_DELETED_EVENT = "Its deal is linked to an event that has been deleted.";

  it("never puts a proposal and its deal on two events: a deal that would join an event, or be given one, beside a proposal under it in another, and a proposal under a deal whose link names a deleted event, are listed instead", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    await before.migrateToHead();
    // Every record here is written after the migration, as a later night finds it: first some records and runs
    // of the join, then what a person or a writer does next, then runs again. Each case is in a venue of its own.
    const names = new Map<string, string>();
    const named = (name: string, recordId: string): string => { names.set(recordId, name); return recordId; };
    const link = async (table: LinkedTable, recordId: string, eventId: string): Promise<void> => {
      await q(`UPDATE ${table} SET event_id = $1 WHERE id = $2`, [eventId, recordId]);
    };
    const deleteEventOf = async (table: LinkedTable, recordId: string): Promise<void> => {
      await q("UPDATE events SET deleted_at = now() WHERE id = $1", [await eventOf(table, recordId)]);
    };
    const planTo = async (p: Place, ...eventIds: readonly string[]): Promise<string> => {
      const planId = await plan(p);
      for (const eventId of eventIds) await linkPlan(eventId, planId);
      return planId;
    };
    type Told = ReadonlyArray<readonly [name: string, kind: Kind, recordId: string]>;
    const cases = new Map<string, { readonly place: Place; readonly records: Told }>();

    // A withdrawn enquiry Q with a lost deal, and a worked enquiry's sent proposal under that deal. The first runs
    // give the proposal its own enquiry's new event (Q can get none, so nothing is waited for). Three of them.
    const lostDeal = async (label: string) => {
      const p = await place(label);
      const q1 = named("Q", await enquiry(p, { state: "withdrawn" })), dealId = named("deal", await deal(p, { stage: "lost", enquiryId: q1 }));
      const q2 = named("Q2", await enquiry(p, { replied: true })), proposalId = named("proposal", await proposal(p, { dealId, enquiryId: q2 }));
      cases.set(label, { place: p, records: [["Q", "enquiry", q1], ["deal", "opportunity", dealId], ["Q2", "enquiry", q2], ["proposal", "proposal", proposalId]] });
      return { p, q1, dealId, proposalId };
    };
    const heldLater = await lostDeal("a lost deal whose enquiry is held in X later");
    const deletedSince = await lostDeal("the same, the proposal deleted since");
    const eventGone = await lostDeal("the same, the proposal's event deleted since");
    // Open deals of no enquiry: the first runs make each an event.
    const openDeal = async (label: string) => {
      const p = await place(label);
      const dealId = named("deal", await deal(p, { stage: "qualified" }));
      return { label, p, dealId };
    };
    const bare = await openDeal("a proposal under a deal whose event was deleted");
    const deletedDeal = await openDeal("a proposal under a deleted deal whose event was deleted");
    const planned = await openDeal("a proposal under a deal whose event was deleted, its floor plan linked to two events");
    // A worked enquiry and its open deal: the first runs make the enquiry an event and the deal joins it.
    const moved = await place("a proposal under a deal whose event was deleted, its enquiry since moved to X");
    const movedQ = named("Q", await enquiry(moved, { replied: true })), movedDeal = named("deal", await deal(moved, { stage: "qualified", enquiryId: movedQ }));
    await settleRings("on the first records");

    // Q is held in X: step 1 joins Q to X, and the lost deal would follow it there beside the proposal.
    for (const c of [heldLater, deletedSince, eventGone]) {
      if (c === deletedSince) await q("UPDATE proposals SET deleted_at = now() WHERE id = $1", [c.proposalId]);
      if (c === eventGone) await deleteEventOf("proposals", c.proposalId);
      await hold(c.p, c.q1, named("X", await event(c.p, "X")));
    }
    // The deal's event is deleted, and a sent proposal is written under the deal.
    for (const c of [bare, deletedDeal, planned]) {
      await deleteEventOf("opportunities", c.dealId);
      const input: ProposalInput = { dealId: c.dealId };
      const records: Array<readonly [string, Kind, string]> = [["deal", "opportunity", c.dealId]];
      if (c === deletedDeal) {
        // The deal is deleted too, and the proposal's own enquiry is held in X: the proposal joins X.
        await q("UPDATE opportunities SET deleted_at = now() WHERE id = $1", [c.dealId]);
        const held = named("Q", await enquiry(c.p));
        await hold(c.p, held, named("X", await event(c.p, "X")));
        records.push(["Q", "enquiry", held]);
        cases.set(c.label, { place: c.p, records: [...records, ["proposal", "proposal", named("proposal", await proposal(c.p, { ...input, enquiryId: held }))]] });
      } else if (c === planned) {
        const twoEvents = await planTo(c.p, named("Y1", await event(c.p, "Y1")), named("Y2", await event(c.p, "Y2")));
        cases.set(c.label, { place: c.p, records: [...records, ["proposal", "proposal", named("proposal", await proposal(c.p, { ...input, plan: twoEvents }))]] });
      } else {
        cases.set(c.label, { place: c.p, records: [...records, ["proposal", "proposal", named("proposal", await proposal(c.p, input))]] });
      }
    }
    // A person moves the enquiry's link to X; the event the join made, which the deal still names, is deleted; a
    // sent proposal of the enquiry is written under the deal.
    await deleteEventOf("opportunities", movedDeal);
    await link("enquiries", movedQ, named("X", await event(moved, "X")));
    cases.set("a proposal under a deal whose event was deleted, its enquiry since moved to X", { place: moved, records: [
      ["Q", "enquiry", movedQ], ["deal", "opportunity", movedDeal],
      ["proposal", "proposal", named("proposal", await proposal(moved, { dealId: movedDeal, enquiryId: movedQ }))]] });
    // An open deal of no enquiry whose sent proposal a writer has joined to Z: nothing else of the deal's reaches
    // an event, so one would be made for it.
    const joinedByAWriter = await place("an open deal whose proposal a writer joined to Z");
    const writersDeal = named("deal", await deal(joinedByAWriter, { stage: "qualified" }));
    const writersProposal = named("proposal", await proposal(joinedByAWriter, { dealId: writersDeal }));
    await link("proposals", writersProposal, named("Z", await event(joinedByAWriter, "Z")));
    cases.set("an open deal whose proposal a writer joined to Z", { place: joinedByAWriter,
      records: [["deal", "opportunity", writersDeal], ["proposal", "proposal", writersProposal]] });
    // An enquiry held in X with two open deals, the newer with a sent proposal a writer has joined to Z. The
    // older deal joins X; the newer would not join X whatever its proposal is in (an open deal already is there),
    // so it is listed as a second open deal, as it was before.
    const secondOpen = await place("a second open deal whose proposal a writer joined to Z");
    const secondsEnquiry = named("Q", await enquiry(secondOpen));
    await hold(secondOpen, secondsEnquiry, named("X", await event(secondOpen, "X")));
    const olderDeal = named("first deal", await deal(secondOpen, { stage: "qualified", enquiryId: secondsEnquiry }));
    const newerDeal = named("deal", await deal(secondOpen, { stage: "qualified", enquiryId: secondsEnquiry }));
    await link("proposals", await proposal(secondOpen, { dealId: newerDeal }), named("Z", await event(secondOpen, "Z")));
    cases.set("a second open deal whose proposal a writer joined to Z", { place: secondOpen,
      records: [["Q", "enquiry", secondsEnquiry], ["first deal", "opportunity", olderDeal], ["deal", "opportunity", newerDeal]] });
    // Near neighbours, which stop no deal. An enquiry held in X with a lost deal, and under the deal: a proposal
    // a writer has put in X itself; or a proposal of another venue, in an event of that venue.
    const neighbour = async (label: string, under: (dealId: string, x: string, p: Place) => Promise<void>): Promise<void> => {
      const p = await place(label);
      const x = named("X", await event(p, "X"));
      const held = named("Q", await enquiry(p));
      await hold(p, held, x);
      const dealId = named("deal", await deal(p, { stage: "lost", enquiryId: held }));
      await under(dealId, x, p);
      cases.set(label, { place: p, records: [["Q", "enquiry", held], ["deal", "opportunity", dealId]] });
    };
    await neighbour("a lost deal whose proposal is already in the event the deal joins", async (dealId, x, p) => {
      await link("proposals", await proposal(p, { dealId }), x);
    });
    const elsewhere = await place("guard elsewhere");
    await neighbour("a lost deal with another venue's proposal under it, in an event of that venue", async (dealId) => {
      await link("proposals", await proposal(elsewhere, { dealId }), await event(elsewhere, "another venue's"));
    });
    // An open deal of no enquiry whose two sent proposals' plans reach Y1 and Y2, with a third proposal a writer
    // has joined to Z: it is listed for the two events its proposals reach, as it was before.
    const manyAndOne = await place("a deal whose proposals reach two events, with a third already in Z");
    const manyDeal = named("deal", await deal(manyAndOne, { stage: "qualified" }));
    await proposal(manyAndOne, { dealId: manyDeal, plan: await planTo(manyAndOne, named("Y1", await event(manyAndOne, "Y1"))) });
    await proposal(manyAndOne, { dealId: manyDeal, plan: await planTo(manyAndOne, named("Y2", await event(manyAndOne, "Y2"))) });
    await link("proposals", await proposal(manyAndOne, { dealId: manyDeal }), named("Z", await event(manyAndOne, "Z")));
    cases.set("a deal whose proposals reach two events, with a third already in Z", { place: manyAndOne, records: [["deal", "opportunity", manyDeal]] });
    await settleRings("on what came later");

    /** Each record's event (an event the join made reads "made", one deleted since "deleted") and the path of its
     *  join in force; the open questions with their live candidates and their words; the count's non-zero numbers. */
    const outcomes: Record<string, unknown> = {};
    const silent: Record<string, string[]> = {};
    for (const [label, c] of cases) {
      const eventNames = new Map((await legacy.query<{ id: string; name: string; deleted: boolean }>(
        "SELECT id, name, deleted_at IS NOT NULL AS deleted FROM events WHERE venue_id = $1", [c.place.venueId])).rows
        .map((row) => [row.id, `${names.get(row.id) ?? "made"}${row.deleted ? ", deleted" : ""}`] as const));
      const records: Record<string, string> = {};
      for (const [name, kind, recordId] of c.records) {
        const eventId = await eventOf(TABLE_OF[kind], recordId);
        records[name] = eventId === null ? "-" : `${eventNames.get(eventId) ?? "?"} (${(await joinOf(kind, recordId))?.[0] ?? "no join"})`;
      }
      const listed = (await legacy.query<{ subject_id: string; reason: string; candidate_event_ids: string[]; detail: string }>(
        `SELECT subject_id, reason, candidate_event_ids, detail FROM event_link_reviews
        WHERE venue_id = $1 AND resolved_at IS NULL AND binding_review_id IS NULL`, [c.place.venueId])).rows
        .map((row) => `${names.get(row.subject_id) ?? "?"}: ${row.reason} [${row.candidate_event_ids.map((eventId) => eventNames.get(eventId) ?? "?").sort().join(", ")}] ${row.detail}`).sort();
      const counted = Object.fromEntries(Object.entries(await readSpineInvariant(drizzle(legacy), c.place.venueId)).filter(([, value]) => value !== 0));
      outcomes[label] = { records, listed, count: counted };
      const found = await silentIn(c.place.venueId, (recordId) => names.get(recordId) ?? recordId);
      if (found.length > 0) silent[label] = found;
    }
    // No case leaves a disagreeing link (none wrote one itself: every pair here was completed, or not, by the join).
    expect(silent).toEqual({});
    expect(outcomes).toEqual({
      // The deal is listed with both events, not joined to X beside its proposal.
      "a lost deal whose enquiry is held in X later": { records: { Q: "X (enquiry_bookings)", deal: "-", Q2: "made (new_event)", proposal: "made (enquiry)" },
        listed: [`deal: paths_disagree [X, made] ${DEAL_BESIDE_ITS_PROPOSAL}`], count: {} },
      // A deleted proposal stops nothing: the deal follows its enquiry.
      "the same, the proposal deleted since": { records: { Q: "X (enquiry_bookings)", deal: "X (enquiry)", Q2: "made (new_event)", proposal: "made (enquiry)" },
        listed: [], count: {} },
      // The proposal's link names a deleted event, another than X all the same: the deal is listed, with the live one.
      "the same, the proposal's event deleted since": { records: { Q: "X (enquiry_bookings)", deal: "-", Q2: "made, deleted (new_event)", proposal: "made, deleted (enquiry)" },
        listed: [`deal: paths_disagree [X] ${DEAL_BESIDE_ITS_PROPOSAL}`], count: { linksToClosedEvents: 2 } },
      // The proposal is listed, not given an event of its own beside its deal's deleted one.
      "a proposal under a deal whose event was deleted": { records: { deal: "made, deleted (new_event)", proposal: "-" },
        listed: [`proposal: paths_disagree [] ${DEAL_OF_A_DELETED_EVENT}`], count: { proposalsWithoutEvent: 1, linksToClosedEvents: 1 } },
      // A deleted deal counts for nothing: the proposal joins its enquiry's event.
      "a proposal under a deleted deal whose event was deleted": { records: { deal: "made, deleted (new_event)", Q: "X (enquiry_bookings)", proposal: "X (enquiry)" },
        listed: [], count: {} },
      // Already listed for its plan's two events: it stays listed for that.
      "a proposal under a deal whose event was deleted, its floor plan linked to two events": { records: { deal: "made, deleted (new_event)", proposal: "-" },
        listed: ["proposal: reaches_many_events [Y1, Y2] Its floor plan is linked to 2 events."], count: { proposalsWithoutEvent: 1, linksToClosedEvents: 1 } },
      // The proposal is listed with its enquiry's event, not joined to X beside its deal's deleted one.
      "a proposal under a deal whose event was deleted, its enquiry since moved to X": { records: { Q: "X (new_event)", deal: "made, deleted (enquiry)", proposal: "-" },
        listed: [`proposal: paths_disagree [X] ${DEAL_OF_A_DELETED_EVENT}`], count: { proposalsWithoutEvent: 1, linksToClosedEvents: 1 } },
      // The deal is listed with Z, not given a new event beside its proposal.
      "an open deal whose proposal a writer joined to Z": { records: { deal: "-", proposal: "Z (no join)" },
        listed: [`deal: paths_disagree [Z] ${DEAL_BESIDE_ITS_PROPOSAL}`], count: { openDealsWithoutEvent: 1 } },
      // Listed as a second open deal, with the event it would otherwise have joined, not for its proposal.
      "a second open deal whose proposal a writer joined to Z": { records: { Q: "X (enquiry_bookings)", "first deal": "X (enquiry)", deal: "-" },
        listed: ["deal: second_open_deal [X] The event its enquiry is joined to already has an open deal."], count: { openDealsWithoutEvent: 1 } },
      // The neighbours stop no deal: each follows its enquiry into X.
      "a lost deal whose proposal is already in the event the deal joins": { records: { Q: "X (enquiry_bookings)", deal: "X (enquiry)" }, listed: [], count: {} },
      "a lost deal with another venue's proposal under it, in an event of that venue": { records: { Q: "X (enquiry_bookings)", deal: "X (enquiry)" }, listed: [], count: {} },
      "a deal whose proposals reach two events, with a third already in Z": { records: { deal: "-" },
        listed: ["deal: reaches_many_events [Y1, Y2] Its proposals with no event reach 2 events."], count: { openDealsWithoutEvent: 1, proposalsWithoutEvent: 2 } },
    });
    expect(await runJoin()).toEqual({ joined: 0, events_made: 0, listed: 0, deals_skipped: 0 });
  }, 180_000);

  it("decides each deal of an enquiry by its own proposals, not by the enquiry's other deal, whichever deal is the older", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    // A worked enquiry with two open deals, each with a sent proposal naming only that deal whose plan reaches
    // an event of its own (Y, Z), and a proposal of the enquiry under the first deal. Written twice: the second
    // time the second deal is the older, so it is read first.
    async function write(label: string, secondOlder: boolean) {
      const p = await place(label);
      const y = await event(p, "Y"), z = await event(p, "Z");
      const enquiryId = await enquiry(p, { replied: true });
      const first = await deal(p, { stage: "qualified", enquiryId });
      const second = await deal(p, { stage: "qualified", enquiryId });
      if (secondOlder) await q("UPDATE opportunities SET created_at = created_at - interval '1 day' WHERE id = $1", [second]);
      const toY = await plan(p), toZ = await plan(p);
      await linkPlan(y, toY);
      await linkPlan(z, toZ);
      const firstOnly = await proposal(p, { dealId: first, plan: toY });
      const enquirys = await proposal(p, { dealId: first, enquiryId });
      const secondOnly = await proposal(p, { dealId: second, plan: toZ });
      return { p, y, z, enquiryId, first, second, firstOnly, enquirys, secondOnly };
    }
    const both = [await write("an enquiry's two deals, the first older", false), await write("an enquiry's two deals, the second older", true)];
    await before.migrateToHead();
    for (const w of both) {
      const listed = (await legacy.query<{ subject_id: string; reason: string; candidate_event_ids: string[] }>(
        `SELECT subject_id, reason, candidate_event_ids FROM event_link_reviews
        WHERE venue_id = $1 AND resolved_at IS NULL AND binding_review_id IS NULL`, [w.p.venueId])).rows
        .map((row) => [row.subject_id, row.reason, [...row.candidate_event_ids].sort()]);
      // Each deal joins the event its own proposals reach; the enquiry, with deals in two events, is listed.
      expect({
        enquiry: await eventOf("enquiries", w.enquiryId), first: await eventOf("opportunities", w.first),
        second: await eventOf("opportunities", w.second), firstOnly: await eventOf("proposals", w.firstOnly),
        enquirys: await eventOf("proposals", w.enquirys), secondOnly: await eventOf("proposals", w.secondOnly), listed,
      }).toEqual({
        enquiry: null, first: w.y, second: w.z, firstOnly: w.y, enquirys: w.y, secondOnly: w.z,
        listed: [[w.enquiryId, "reaches_many_events", [w.y, w.z].sort()]],
      });
    }
  }, 180_000);

  // -- Other shapes whose outcome turns on their records' ages -------------------------------------------------
  // Found after the rings and pinned the same way. A row is a few records in a venue of its own, written after
  // the migration with the writers above (a minute apart in the order they are written, so the order of writing
  // is the order of age) and read as a ring row is (ringLine): an event the row wrote is named by its own name,
  // one the join made by the record it was made for. A row is written and settled (runs until one changes nothing)
  // before the next is written, unless the case says two rows are settled by the same runs: the rounds are the
  // whole run's, over every venue, so which kind of round comes next turns on whether anything joined anywhere.

  interface AgedRow { readonly label: string; readonly place: Place; readonly names: Map<string, string>; readonly shown: ToldRecord[] }
  const agedRow = async (label: string): Promise<AgedRow> => ({ label, place: await place(label), names: new Map(), shown: [] });
  /** Names an event or a record of a row. */
  const told = (row: AgedRow, name: string, recordId: string): string => {
    row.names.set(recordId, name);
    return recordId;
  };
  /** The records a row is read for, in the order they are shown. */
  const show = (row: AgedRow, kind: Kind, ...recordIds: readonly string[]): void => {
    for (const recordId of recordIds) row.shown.push({ name: row.names.get(recordId) ?? "?", kind, id: recordId });
  };
  /** Reads rows whose runs have ended: each as one line (ringLine), and what its runs left silently (silentIn), if
   *  anything. */
  async function readAged(rows: Record<string, string>, silent: Record<string, string[]>, ...settled: readonly AgedRow[]): Promise<void> {
    for (const row of settled) {
      rows[row.label] = ringLine(await ringState(row));
      const found = await silentIn(row.place.venueId, (recordId) => row.names.get(recordId) ?? recordId);
      if (found.length > 0) silent[row.label] = found;
    }
  }

  /** Join records and questions that name a row of another venue than their own: a join record or a question whose
   *  record is another venue's, and a question with a candidate that is not an event of its venue. (crossVenueLinks
   *  reads the links themselves, and the events join records name.) */
  const crossVenueRecords = (): Promise<number> => count(`SELECT ((
      SELECT count(*) FROM event_link_joins j WHERE j.venue_id IS DISTINCT FROM (CASE j.subject_kind
        WHEN 'enquiry' THEN (SELECT x.venue_id FROM enquiries x WHERE x.id = j.subject_id)
        WHEN 'opportunity' THEN (SELECT x.venue_id FROM opportunities x WHERE x.id = j.subject_id)
        WHEN 'proposal' THEN (SELECT x.venue_id FROM proposals x WHERE x.id = j.subject_id)
        ELSE (SELECT x.venue_id FROM proposal_deposit_requests x WHERE x.id = j.subject_id) END)
    ) + (
      SELECT count(*) FROM event_link_reviews l WHERE l.binding_review_id IS NULL AND (l.venue_id IS DISTINCT FROM (CASE l.subject_kind
        WHEN 'enquiry' THEN (SELECT x.venue_id FROM enquiries x WHERE x.id = l.subject_id)
        WHEN 'opportunity' THEN (SELECT x.venue_id FROM opportunities x WHERE x.id = l.subject_id)
        ELSE (SELECT x.venue_id FROM proposals x WHERE x.id = l.subject_id) END)
        OR EXISTS (SELECT 1 FROM unnest(l.candidate_event_ids) AS c(id)
          WHERE NOT EXISTS (SELECT 1 FROM events e WHERE e.id = c.id AND e.venue_id = l.venue_id)))
    ))::int AS count`);

  /** An enquiry that waits on an enquiry a last round lists; no two of them wait on each other. X and Y are live
   *  events; QX is held in X and has a lost deal D4, QY is held in Y and has a lost deal D5; D3 is a lost deal of
   *  no enquiry. M, a worked enquiry with an open deal DM, has three proposals under other deals: S1 under D3, and
   *  S2 under D4 and S3 under D5, each accepted with a deposit request naming an event since deleted (so each is
   *  listed and keeps no event). M waits on D3 until a last round, which stops waiting for a deal that can get no
   *  event and lists M: its other two deals are in two events. Q, a worked enquiry with a deal DQ (lost, unless
   *  `dqStage` says otherwise), has a sent proposal PQ under DM: it waits on M's deal. R, a worked enquiry, has a
   *  sent proposal PR under DQ: it waits on Q's deal. `ages` is M, Q and R, oldest first. */
  async function waiterOnAListedEnquiry(label: string, ages: readonly string[], dqStage = "lost"): Promise<AgedRow> {
    const row = await agedRow(label), p = row.place;
    const x = told(row, "X", await event(p, "X")), y = told(row, "Y", await event(p, "Y")), gone = await event(p, "gone", true);
    const qx = told(row, "QX", await enquiry(p)), qy = told(row, "QY", await enquiry(p));
    await hold(p, qx, x);
    await hold(p, qy, y);
    const three = new Map<string, string>();
    for (const one of ages) three.set(one, told(row, one, await enquiry(p, { replied: true })));
    const m = three.get("M"), q1 = three.get("Q"), r = three.get("R");
    if (m === undefined || q1 === undefined || r === undefined) throw new Error("The ages name M, Q and R");
    const d3 = told(row, "D3", await deal(p, { stage: "lost" }));
    const d4 = told(row, "D4", await deal(p, { stage: "lost", enquiryId: qx })), d5 = told(row, "D5", await deal(p, { stage: "lost", enquiryId: qy }));
    const dm = told(row, "DM", await deal(p, { stage: "qualified", enquiryId: m })), dq = told(row, "DQ", await deal(p, { stage: dqStage, enquiryId: q1 }));
    const s1 = told(row, "S1", await proposal(p, { dealId: d3, enquiryId: m }));
    const s2 = told(row, "S2", await proposal(p, { status: "accepted", dealId: d4, enquiryId: m }));
    const s3 = told(row, "S3", await proposal(p, { status: "accepted", dealId: d5, enquiryId: m }));
    await depositRequest(p, s2, gone);
    await depositRequest(p, s3, gone);
    const pq = told(row, "PQ", await proposal(p, { dealId: dm, enquiryId: q1 })), pr = told(row, "PR", await proposal(p, { dealId: dq, enquiryId: r }));
    show(row, "enquiry", qx, qy, m, q1, r);
    show(row, "opportunity", d3, d4, d5, dm, dq);
    show(row, "proposal", s1, s2, s3, pq, pr);
    return row;
  }

  /** A plain neighbour for the rows above, in a venue of its own: one worked enquiry W whose proposals sit under
   *  other deals, so that W waits until a last round, with no other enquiry beside it that waits. Nothing in it
   *  turns on an age. P0, a sent proposal of W's, is under D0, a lost deal of no enquiry: the last round stops
   *  waiting for D0. With nothing more, that round makes W an event ("makes"). With PZ too, an accepted proposal
   *  of W's under DZ, the lost deal of QZ, which is held in the live event Z (PZ's deposit request names an event
   *  since deleted, so PZ is listed and keeps no event), that round joins W to Z ("joins"). With PY as well, the
   *  same under DY, the lost deal of QY, held in Y, that round lists W for the two events ("lists"). */
  async function plainNeighbour(label: string, lastRound: "makes" | "joins" | "lists"): Promise<AgedRow> {
    const row = await agedRow(label), p = row.place;
    const held = async (name: string): Promise<readonly [enquiryId: string, dealId: string]> => {
      const enquiryId = told(row, `Q${name}`, await enquiry(p));
      await hold(p, enquiryId, told(row, name, await event(p, name)));
      return [enquiryId, told(row, `D${name}`, await deal(p, { stage: "lost", enquiryId }))];
    };
    const z = lastRound === "makes" ? undefined : await held("Z"), y = lastRound === "lists" ? await held("Y") : undefined;
    const w = told(row, "W", await enquiry(p, { replied: true })), d0 = told(row, "D0", await deal(p, { stage: "lost" }));
    const proposals = [told(row, "P0", await proposal(p, { dealId: d0, enquiryId: w }))];
    const gone = await event(p, "gone", true);
    for (const [name, under] of [["PZ", z], ["PY", y]] as const) {
      if (under === undefined) continue;
      const proposalId = told(row, name, await proposal(p, { status: "accepted", dealId: under[1], enquiryId: w }));
      await depositRequest(p, proposalId, gone);
      proposals.push(proposalId);
    }
    show(row, "enquiry", ...(z === undefined ? [] : [z[0]]), ...(y === undefined ? [] : [y[0]]), w);
    show(row, "opportunity", d0, ...(z === undefined ? [] : [z[1]]), ...(y === undefined ? [] : [y[1]]));
    show(row, "proposal", ...proposals);
    return row;
  }

  /** The two ways a row of waiterOnAListedEnquiry ends (ringLine). */
  const WAITER_ONE_EVENT = "made Q | QX=X enquiry_bookings, QY=Y enquiry_bookings, M=-, Q=Q new_event, R=Q proposal, D3=-, D4=X enquiry, D5=Y enquiry, DM=-, DQ=Q enquiry, S1=-, S2=-, S3=-, PQ=-, PR=Q deal | listed M reaches_many_events (X, Y), S2 paths_disagree (X), S3 paths_disagree (Y) | count proposalsWithoutEvent 4, openDealsWithoutEvent 1, workedEnquiriesWithoutEvent 1, linksToClosedEvents 2";
  const WAITER_TWO_EVENTS = "made Q, R | QX=X enquiry_bookings, QY=Y enquiry_bookings, M=-, Q=Q new_event, R=R new_event, D3=-, D4=X enquiry, D5=Y enquiry, DM=-, DQ=Q enquiry, S1=-, S2=-, S3=-, PQ=-, PR=- | listed M reaches_many_events (X, Y), PR paths_disagree (Q, R), S2 paths_disagree (X), S3 paths_disagree (Y) | count proposalsWithoutEvent 5, openDealsWithoutEvent 1, workedEnquiriesWithoutEvent 1, linksToClosedEvents 2";
  /** How each plain neighbour ends, alone or in company (ringLine). */
  const NEIGHBOUR_ENDS = {
    makes: "made W | W=W new_event, D0=-, P0=W enquiry | listed none | count zero",
    joins: "made none | QZ=Z enquiry_bookings, W=Z proposal, D0=-, DZ=Z enquiry, P0=Z enquiry, PZ=- | listed PZ paths_disagree (Z) | count proposalsWithoutEvent 1, linksToClosedEvents 1",
    lists: "made none | QZ=Z enquiry_bookings, QY=Y enquiry_bookings, W=-, D0=-, DZ=Z enquiry, DY=Y enquiry, P0=-, PZ=-, PY=- | listed PY paths_disagree (Y), PZ paths_disagree (Z), W reaches_many_events (Y, Z) | count proposalsWithoutEvent 3, workedEnquiriesWithoutEvent 1, linksToClosedEvents 2",
  } as const;

  /** Every row of the case below, as the join leaves it once runs change nothing more. Alone, R is made an event of
   *  its own, and its proposal listed, only when R is the oldest of the three and Q is older than M: the last round
   *  then reads R and Q before it lists M, joins nothing, and a cycle round follows, which makes R and then Q. In
   *  the other five orders, and with Q's deal open, that last round makes Q, and R joins Q's event. In company the
   *  same records in that one order end as the other five do when another venue's records join or are made in that
   *  same last round (a round that joined anything anywhere is followed by a join round, never a cycle round), and
   *  as they do alone when the other venue's records are only listed in it, whichever venue's records are the
   *  older. Each neighbour ends as it ends alone. */
  const WAITER_ROWS: Readonly<Record<string, string>> = {
    "ages M<Q<R": WAITER_ONE_EVENT,
    "ages M<R<Q": WAITER_ONE_EVENT,
    "ages Q<M<R": WAITER_ONE_EVENT,
    "ages Q<R<M": WAITER_ONE_EVENT,
    "ages R<M<Q": WAITER_ONE_EVENT,
    "ages R<Q<M": WAITER_TWO_EVENTS,
    "ages R<M<Q, Q's deal open": WAITER_ONE_EVENT,
    "ages R<Q<M, Q's deal open": WAITER_ONE_EVENT,
    "a neighbour whose last round makes, alone": NEIGHBOUR_ENDS.makes,
    "a neighbour whose last round joins, alone": NEIGHBOUR_ENDS.joins,
    "a neighbour whose last round lists, alone": NEIGHBOUR_ENDS.lists,
    "ages R<Q<M, beside an older neighbour whose last round makes": WAITER_ONE_EVENT,
    "an older neighbour whose last round makes, beside ages R<Q<M": NEIGHBOUR_ENDS.makes,
    "ages R<Q<M, beside a younger neighbour whose last round makes": WAITER_ONE_EVENT,
    "a younger neighbour whose last round makes, beside ages R<Q<M": NEIGHBOUR_ENDS.makes,
    "ages R<Q<M, beside an older neighbour whose last round joins": WAITER_ONE_EVENT,
    "an older neighbour whose last round joins, beside ages R<Q<M": NEIGHBOUR_ENDS.joins,
    "ages R<Q<M, beside a younger neighbour whose last round joins": WAITER_ONE_EVENT,
    "a younger neighbour whose last round joins, beside ages R<Q<M": NEIGHBOUR_ENDS.joins,
    "ages R<Q<M, beside an older neighbour whose last round lists": WAITER_TWO_EVENTS,
    "an older neighbour whose last round lists, beside ages R<Q<M": NEIGHBOUR_ENDS.lists,
    "ages R<Q<M, beside a younger neighbour whose last round lists": WAITER_TWO_EVENTS,
    "a younger neighbour whose last round lists, beside ages R<Q<M": NEIGHBOUR_ENDS.lists,
    "ages R<Q<M, beside ages R<M<Q": WAITER_ONE_EVENT,
    "ages R<M<Q, beside ages R<Q<M": WAITER_ONE_EVENT,
  };

  it("ends an enquiry that waits on an enquiry a last round lists, alone in every order of age and beside another venue's records in the one order that ends with two events alone, as written here: one event, or two and a listing, by which enquiry is read first and by whether anything joined anywhere in that round", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    await before.migrateToHead();
    const rows: Record<string, string> = {}, silent: Record<string, string[]> = {};
    const settled = async (...together: readonly AgedRow[]): Promise<void> => {
      await settleRings(`on ${together.map((row) => row.label).join(" and ")}`);
      await readAged(rows, silent, ...together);
    };
    // Alone: each order of age, then Q's deal open, then each neighbour.
    for (const ages of everyOrder(["M", "Q", "R"])) await settled(await waiterOnAListedEnquiry(`ages ${ages.join("<")}`, ages));
    for (const ages of [["R", "M", "Q"], ["R", "Q", "M"]]) await settled(await waiterOnAListedEnquiry(`ages ${ages.join("<")}, Q's deal open`, ages, "qualified"));
    for (const lastRound of ["makes", "joins", "lists"] as const) await settled(await plainNeighbour(`a neighbour whose last round ${lastRound}, alone`, lastRound));
    // In company: the one order that ends otherwise alone, and a neighbour written before it (every record of the
    // neighbour's the older) or after it, the two settled by the same runs.
    const alone = ["R", "Q", "M"], named = `ages ${alone.join("<")}`;
    for (const lastRound of ["makes", "joins", "lists"] as const) {
      for (const age of ["an older", "a younger"] as const) {
        const neighbour = `${age} neighbour whose last round ${lastRound}`;
        const first = age === "an older" ? await plainNeighbour(`${neighbour}, beside ${named}`, lastRound) : undefined;
        const row = await waiterOnAListedEnquiry(`${named}, beside ${neighbour}`, alone);
        await settled(row, first ?? await plainNeighbour(`${neighbour}, beside ${named}`, lastRound));
      }
    }
    // And beside itself in another order: one whose last round makes Q.
    const other = ["R", "M", "Q"];
    await settled(await waiterOnAListedEnquiry(`${named}, beside ages ${other.join("<")}`, alone), await waiterOnAListedEnquiry(`ages ${other.join("<")}, beside ${named}`, other));
    console.log(`rows of a waiter on a listed enquiry: ${JSON.stringify(rows, null, 1)}`);
    // Every row ends as written above, nothing is left silently, and nothing of one venue names a row of another:
    // no link, no deposit request, no join record, no question and no question's candidate.
    expect({ rows, silent, crossing: await crossVenueLinks() + await crossVenueRecords() }).toEqual({ rows: WAITER_ROWS, silent: {}, crossing: 0 });
    expect(await joinsWithoutRecord()).toBe(0);
  }, 180_000);

  /** One enquiry Q with two open deals, D1 and D2, and a sent proposal S under D9, a lost deal of no enquiry, so
   *  that Q's deals wait for Q until a last round. D1 has an accepted proposal P1 that names only the deal, whose
   *  deposit request names the live event X. `older` is the deal written first. */
  async function twoOpenDealsOfOneEnquiry(label: string, state: string, older: "D1" | "D2"): Promise<AgedRow> {
    const row = await agedRow(label), p = row.place;
    const x = told(row, "X", await event(p, "X"));
    const q1 = told(row, "Q", await enquiry(p, { state, replied: true })), d9 = told(row, "D9", await deal(p, { stage: "lost" }));
    const deals = new Map<string, string>();
    for (const one of older === "D1" ? ["D1", "D2"] : ["D2", "D1"]) deals.set(one, told(row, one, await deal(p, { stage: "qualified", enquiryId: q1 })));
    const d1 = deals.get("D1"), d2 = deals.get("D2");
    if (d1 === undefined || d2 === undefined) throw new Error("The row has two open deals");
    const s = told(row, "S", await proposal(p, { dealId: d9, enquiryId: q1 })), p1 = told(row, "P1", await proposal(p, { status: "accepted", dealId: d1 }));
    await depositRequest(p, p1, x);
    show(row, "enquiry", q1);
    show(row, "opportunity", d9, d1, d2);
    show(row, "proposal", s, p1);
    return row;
  }

  /** Every row of the case below, as the join leaves it once runs change nothing more. A last round's step 2 reads
   *  the deals of a closed enquiry oldest first, each by its own proposals. D1 the older: D1 joins X, the one event
   *  its proposal reaches, and then D2, with nothing of its own, has an event made for Q: Q's two open deals end
   *  in two events, nothing is listed and the count is zero. D2 the older: the event is made for Q through D2, and
   *  D1 then follows Q into it, where D2 is, and is listed as a second open deal. For an open enquiry step 1 of
   *  that round makes Q's event first, and the two orders differ only in which open deal joins it. */
  const TWO_OPEN_DEALS_ROWS: Readonly<Record<string, string>> = {
    "a withdrawn enquiry, D1 the older": "made Q | Q=Q new_event, D9=-, D1=X proposal, D2=Q enquiry, S=Q enquiry, P1=X deal | listed none | count zero",
    "a withdrawn enquiry, D2 the older": "made Q | Q=Q new_event, D9=-, D1=-, D2=Q enquiry, S=Q enquiry, P1=- | listed D1 second_open_deal (Q) | count proposalsWithoutEvent 1, openDealsWithoutEvent 1",
    "an open enquiry, D1 the older": "made Q | Q=Q new_event, D9=-, D1=Q enquiry, D2=-, S=Q enquiry, P1=- | listed D2 second_open_deal (Q), P1 paths_disagree (Q, X) | count proposalsWithoutEvent 1, openDealsWithoutEvent 1",
    "an open enquiry, D2 the older": "made Q | Q=Q new_event, D9=-, D1=-, D2=Q enquiry, S=Q enquiry, P1=- | listed D1 second_open_deal (Q) | count proposalsWithoutEvent 1, openDealsWithoutEvent 1",
  };

  it("makes an event for a closed enquiry through one of its open deals in the round in which another of them joins a live event, or lists that other one, by which deal is the older: both orders, and an open enquiry's, as written here", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    await before.migrateToHead();
    const rows: Record<string, string> = {}, silent: Record<string, string[]> = {};
    for (const [state, what] of [["withdrawn", "a withdrawn enquiry"], ["under_review", "an open enquiry"]] as const) {
      for (const older of ["D1", "D2"] as const) {
        const row = await twoOpenDealsOfOneEnquiry(`${what}, ${older} the older`, state, older);
        await settleRings(`on ${row.label}`);
        await readAged(rows, silent, row);
      }
    }
    console.log(`rows of an enquiry's two open deals: ${JSON.stringify(rows, null, 1)}`);
    expect({ rows, silent }).toEqual({ rows: TWO_OPEN_DEALS_ROWS, silent: {} });
    expect(await joinsWithoutRecord()).toBe(0);
  }, 180_000);

  /** A withdrawn enquiry Q that names no occasion, with two deals: D1, whose occasion is a wedding, and D2, whose
   *  occasion is a conference. Through "proposals": the deals are lost, and Q has a sent proposal under each (P1
   *  under D1, P2 under D2), the one under `older`'s deal written first; step 3 makes Q's event through the older
   *  proposal. Through "deals": the deals are open and `older` is written first; step 2 makes Q's event through the
   *  older deal. */
  async function enquiryThatNamesNoOccasion(label: string, through: "proposals" | "deals", older: "D1" | "D2"): Promise<readonly [row: AgedRow, enquiryId: string]> {
    const row = await agedRow(label), p = row.place;
    const q1 = told(row, "Q", await enquiry(p, { state: "withdrawn", eventType: null }));
    const inOrder = (first: string, second: string): readonly string[] => (older === "D1" ? [first, second] : [second, first]);
    const deals = new Map<string, string>();
    for (const one of through === "deals" ? inOrder("D1", "D2") : ["D1", "D2"]) {
      deals.set(one, told(row, one, await deal(p, { stage: through === "deals" ? "qualified" : "lost", enquiryId: q1 })));
    }
    const d1 = deals.get("D1"), d2 = deals.get("D2");
    if (d1 === undefined || d2 === undefined) throw new Error("The row has two deals");
    await q("UPDATE opportunities SET event_type = 'wedding' WHERE id = $1", [d1]);
    await q("UPDATE opportunities SET event_type = 'conference' WHERE id = $1", [d2]);
    const proposals = new Map<string, string>();
    if (through === "proposals") {
      for (const one of inOrder("P1", "P2")) proposals.set(one, told(row, one, await proposal(p, { dealId: one === "P1" ? d1 : d2, enquiryId: q1 })));
    }
    show(row, "enquiry", q1);
    show(row, "opportunity", d1, d2);
    show(row, "proposal", ...["P1", "P2"].flatMap((one) => proposals.get(one) ?? []));
    return [row, q1];
  }

  /** Every row of the case below, as the join leaves it once runs change nothing more, and the occasion of the
   *  event made for Q: the older proposal's deal's, or the older open deal's. */
  const OCCASION_ROWS: Readonly<Record<string, string>> = {
    "two sent proposals under two lost deals, the wedding's the older":
      "made Q | Q=Q new_event, D1=Q enquiry, D2=Q enquiry, P1=Q enquiry, P2=Q enquiry | listed none | count zero | occasion wedding",
    "two sent proposals under two lost deals, the conference's the older":
      "made Q | Q=Q new_event, D1=Q enquiry, D2=Q enquiry, P1=Q enquiry, P2=Q enquiry | listed none | count zero | occasion conference",
    "two open deals, the wedding the older":
      "made Q | Q=Q new_event, D1=Q enquiry, D2=- | listed D2 second_open_deal (Q) | count openDealsWithoutEvent 1 | occasion wedding",
    "two open deals, the conference the older":
      "made Q | Q=Q new_event, D1=-, D2=Q enquiry | listed D1 second_open_deal (Q) | count openDealsWithoutEvent 1 | occasion conference",
  };

  it("gives an event made for an enquiry that names no occasion the occasion of the older of its proposals' deals, or of the older of its open deals", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    await before.migrateToHead();
    const rows: Record<string, string> = {}, silent: Record<string, string[]> = {};
    for (const [through, what] of [["proposals", "two sent proposals under two lost deals"], ["deals", "two open deals"]] as const) {
      for (const [older, occasion] of [["D1", "wedding"], ["D2", "conference"]] as const) {
        const [row, enquiryId] = await enquiryThatNamesNoOccasion(`${what}, the ${occasion}${through === "proposals" ? "'s" : ""} the older`, through, older);
        await settleRings(`on ${row.label}`);
        await readAged(rows, silent, row);
        rows[row.label] = `${rows[row.label] ?? "not read"} | occasion ${String((await eventRow(await eventOf("enquiries", enquiryId)))["event_type"])}`;
      }
    }
    console.log(`rows of the occasion: ${JSON.stringify(rows, null, 1)}`);
    expect({ rows, silent }).toEqual({ rows: OCCASION_ROWS, silent: {} });
  }, 180_000);

  /** A chain, no ring: R waits on the deal of C, which waits on the deal of W, which waits on a deal that can get
   *  no event. W is a worked enquiry with a lost deal DW and a sent proposal P0 under D0, a lost deal of no
   *  enquiry. C is an enquiry (withdrawn, unless `stateOfC` says otherwise) with a lost deal DC and a sent proposal
   *  PC under DW. R is a worked enquiry with a sent proposal PR under DC. `ages` is W, C and R, oldest first; the
   *  three deals and then the three proposals are written after them, in one order. */
  async function waiterOnAClosedEnquiry(label: string, ages: readonly string[], stateOfC = "withdrawn"): Promise<AgedRow> {
    const row = await agedRow(label), p = row.place;
    const three = new Map<string, string>();
    for (const one of ages) three.set(one, told(row, one, await enquiry(p, one === "C" ? { state: stateOfC } : { replied: true })));
    const w = three.get("W"), c = three.get("C"), r = three.get("R");
    if (w === undefined || c === undefined || r === undefined) throw new Error("The ages name W, C and R");
    const d0 = told(row, "D0", await deal(p, { stage: "lost" }));
    const dw = told(row, "DW", await deal(p, { stage: "lost", enquiryId: w })), dc = told(row, "DC", await deal(p, { stage: "lost", enquiryId: c }));
    const p0 = told(row, "P0", await proposal(p, { dealId: d0, enquiryId: w }));
    const pc = told(row, "PC", await proposal(p, { dealId: dw, enquiryId: c })), pr = told(row, "PR", await proposal(p, { dealId: dc, enquiryId: r }));
    show(row, "enquiry", w, c, r);
    show(row, "opportunity", d0, dw, dc);
    show(row, "proposal", p0, pc, pr);
    return row;
  }

  /** The two ways a row of waiterOnAClosedEnquiry ends in the case below (ringLine). */
  const CLOSED_CHAIN_TWO_EVENTS = "made R, W | W=W new_event, C=W proposal, R=R new_event, D0=-, DW=W enquiry, DC=-, P0=W enquiry, PC=W deal, PR=R enquiry | listed DC paths_disagree (R, W) | count zero";
  const OPEN_CHAIN_ONE_EVENT = "made W | W=W new_event, C=W proposal, R=W proposal, D0=-, DW=W enquiry, DC=W enquiry, P0=W enquiry, PC=W deal, PR=W deal | listed none | count zero";

  /** Every row of the case below, as the join leaves it once runs change nothing more. The last round makes W an
   *  event, DW follows W into it, and the first pass of step 3 joins P0 and PC there. With C closed, the second
   *  pass of that same round then reads C as an enquiry that can get no event (a closed enquiry is waited for
   *  through a proposal of its own with no event under another's deal, and PC has just been joined), so it makes R
   *  an event through PR. The round after, C follows PC into W's event, and DC, which would follow C there beside
   *  PR in R's event, is listed instead. With C open, R waits that round out, and C, DC, PR and R all join W's
   *  event in the rounds after. The closed chain is written in the six orders of its three enquiries' ages; the
   *  open one in one. */
  const CLOSED_CHAIN_ROWS: Readonly<Record<string, string>> = {
    "C withdrawn, ages C<R<W": CLOSED_CHAIN_TWO_EVENTS,
    "C withdrawn, ages C<W<R": CLOSED_CHAIN_TWO_EVENTS,
    "C withdrawn, ages R<C<W": CLOSED_CHAIN_TWO_EVENTS,
    "C withdrawn, ages R<W<C": CLOSED_CHAIN_TWO_EVENTS,
    "C withdrawn, ages W<C<R": CLOSED_CHAIN_TWO_EVENTS,
    "C withdrawn, ages W<R<C": CLOSED_CHAIN_TWO_EVENTS,
    "C under review, ages W<C<R": OPEN_CHAIN_ONE_EVENT,
  };

  it("makes an event for an enquiry that waits on a closed enquiry's deal in the last round that joins the closed enquiry's own waiting proposal, and lists that deal: the six orders of the three enquiries' ages as written here, and one event when that enquiry is open", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    await before.migrateToHead();
    const rows: Record<string, string> = {}, silent: Record<string, string[]> = {};
    const settled = async (row: AgedRow): Promise<void> => {
      await settleRings(`on ${row.label}`);
      await readAged(rows, silent, row);
    };
    for (const ages of everyOrder(["W", "C", "R"])) await settled(await waiterOnAClosedEnquiry(`C withdrawn, ages ${ages.join("<")}`, ages));
    await settled(await waiterOnAClosedEnquiry("C under review, ages W<C<R", ["W", "C", "R"], "under_review"));
    console.log(`rows of a waiter on a closed enquiry: ${JSON.stringify(rows, null, 1)}`);
    // Every row ends as written above, and nothing is left silently (silentIn): no disagreeing link, and no record
    // with no event that nothing accounts for.
    expect({ rows, silent }).toEqual({ rows: CLOSED_CHAIN_ROWS, silent: {} });
    expect(await joinsWithoutRecord()).toBe(0);
  }, 180_000);

  // -- A seeded sample of shapes ---------------------------------------------------------------------------------
  // The cases above pin shapes somebody thought of. This one writes shapes nobody drew (its seeds were chosen:
  // SAMPLE_SEEDS, below). Each seed gives one
  // shape (events, floor plans, enquiries, held dates, deals, proposals, deposit requests, a writer's links) and
  // what a later night brings (held dates, deleted events, a writer's links, new records, deals moved to another
  // enquiry and proposals to another deal). Every number of a shape comes from the seed, and every enquiry, deal
  // and proposal is written with a created_at of its own (an event, a held date and a deposit request take the
  // moment they are written, which none of the join's three loops orders by; ids are random). Each shape is
  // written three times, in three venues of one database, settled by the same runs. The three differ in their ids;
  // no two records of a shape are of one age, so no id breaks a tie between them, and the copies end the same.

  /** Numbers in [0, 1) from a seed, the same on every machine (Park and Miller's generator, in whole numbers). */
  function numbersFrom(seed: number): () => number {
    let state = (seed % 2147483646) + 1;
    const next = (): number => {
      state = (state * 48271) % 2147483647;
      return (state - 1) / 2147483646;
    };
    for (let warm = 0; warm < 8; warm += 1) next();
    return next;
  }

  /** One step of a shape. `event`, `plan`, `enquiry`, `deal`, `proposal` and `record` say which of the copy's own, by
   *  the order they were written (sampleWrite). */
  type SampleOp =
    | { readonly op: "event"; readonly deleted: boolean }
    | { readonly op: "plan"; readonly events: readonly number[] }
    | { readonly op: "enquiry"; readonly state: string; readonly eventType: string | null; readonly replied: boolean; readonly plan: number | null; readonly minute: number }
    | { readonly op: "hold"; readonly enquiry: number; readonly event: number | null }
    | { readonly op: "deal"; readonly stage: string; readonly enquiry: number | null; readonly minute: number }
    | { readonly op: "proposal"; readonly status: string; readonly deal: number | null; readonly enquiry: number | null; readonly plan: number | null; readonly minute: number }
    | { readonly op: "depositRequest"; readonly proposal: number; readonly event: number | "its proposal's" | null }
    | { readonly op: "link"; readonly kind: Kind; readonly record: number; readonly event: number }
    | { readonly op: "deleteEventOf"; readonly kind: Kind; readonly record: number }
    | { readonly op: "moveDeal"; readonly deal: number; readonly enquiry: number | null }
    | { readonly op: "moveProposal"; readonly proposal: number; readonly deal: number | null };
  type SampleOpOf<Op extends SampleOp["op"]> = Extract<SampleOp, { readonly op: Op }>;

  const KINDS: readonly Kind[] = ["enquiry", "opportunity", "proposal"];

  /** The shape a seed gives: what is written first, and what a later night brings. */
  function sampleShape(seed: number): readonly [first: readonly SampleOp[], later: readonly SampleOp[]] {
    const next = numbersFrom(seed);
    const below = (n: number): number => Math.floor(next() * n);
    const chance = (p: number): boolean => next() < p;
    const some = (p: number): number | null => (chance(p) ? below(1000) : null);
    function oneOf<T>(table: ReadonlyArray<readonly [T, number]>, otherwise: T): T {
      let left = next() * table.reduce((sum, [, weight]) => sum + weight, 0);
      for (const [value, weight] of table) {
        left -= weight;
        if (left < 0) return value;
      }
      return otherwise;
    }
    // A minute of its own for every record, so no two records of a shape are of one age.
    const taken = new Set<number>();
    const minute = (from: number): number => {
      let m = from + below(240);
      while (taken.has(m)) m += 1;
      taken.add(m);
      return m;
    };
    const kind = (): Kind => KINDS[below(3)] ?? "proposal";
    const enquiryOp = (from: number): SampleOpOf<"enquiry"> => ({
      op: "enquiry",
      state: oneOf([["under_review", 4], ["submitted", 2], ["withdrawn", 2.5], ["rejected", 0.5], ["draft", 1]], "under_review"),
      eventType: oneOf<string | null>([["wedding", 8], [null, 1], ["venue-access", 1]], "wedding"),
      replied: chance(0.5), plan: some(0.25), minute: minute(from),
    });
    const dealOp = (from: number): SampleOpOf<"deal"> => ({
      op: "deal", stage: oneOf([["new", 2], ["qualified", 2.5], ["won", 1], ["lost", 3.5], ["archived", 1]], "lost"),
      enquiry: some(0.75), minute: minute(from),
    });
    const proposalOp = (from: number): SampleOpOf<"proposal"> => ({
      op: "proposal", status: oneOf([["draft", 1.5], ["sent", 4.5], ["accepted", 2], ["declined", 2]], "sent"),
      deal: some(0.7), enquiry: some(0.6), plan: some(0.25), minute: minute(from),
    });

    const first: SampleOp[] = [];
    for (let n = below(4); n > 0; n -= 1) first.push({ op: "event", deleted: chance(0.2) });
    for (let n = below(3); n > 0; n -= 1) first.push({ op: "plan", events: Array.from({ length: [0, 1, 1, 2][below(4)] ?? 1 }, () => below(1000)) });
    const enquiries = 1 + below(3);
    for (let n = 0; n < enquiries; n += 1) first.push(enquiryOp(0));
    for (let n = 0; n < enquiries; n += 1) if (chance(0.3)) first.push({ op: "hold", enquiry: n, event: below(1000) });
    const deals = below(4);
    for (let n = 0; n < deals; n += 1) first.push(dealOp(0));
    const proposals = below(5);
    for (let n = 0; n < proposals; n += 1) {
      const one = proposalOp(0);
      first.push(one);
      if (one.status === "accepted" && chance(0.5)) first.push({ op: "depositRequest", proposal: n, event: some(0.5) });
    }
    // Now and then two enquiries that wait on each other's deals: each with a deal, and a sent proposal under the other's.
    if (enquiries >= 2 && chance(0.2)) {
      const stage = chance(0.5) ? "qualified" : "lost";
      first.push({ op: "deal", stage, enquiry: 0, minute: minute(0) }, { op: "deal", stage, enquiry: 1, minute: minute(0) });
      first.push({ op: "proposal", status: "sent", deal: deals + 1, enquiry: 0, plan: null, minute: minute(0) },
        { op: "proposal", status: "sent", deal: deals, enquiry: 1, plan: null, minute: minute(0) });
    }
    if (chance(0.3)) for (let n = 1 + below(2); n > 0; n -= 1) first.push({ op: "link", kind: kind(), record: below(1000), event: below(1000) });

    // A later night, leaning to what meets the join's two guards: an event deleted under a deal, a writer's link on a
    // proposal, a new proposal, a held date, a deal or a proposal moved. A new record is older than the shape's, now
    // and then.
    const later: SampleOp[] = [];
    for (let n = 1 + below(3); n > 0; n -= 1) {
      const what = oneOf([["hold", 2], ["deleteEventOf", 4], ["link", 4], ["proposal", 5], ["deal", 1], ["enquiry", 1], ["moveDeal", 2],
        ["depositRequest", 1.5], ["moveProposal", 2]], "link");
      const from = chance(0.2) ? -300 : 1000;
      if (what === "hold") later.push({ op: "hold", enquiry: below(1000), event: chance(0.7) ? null : below(1000) });
      else if (what === "deleteEventOf") later.push({ op: "deleteEventOf", kind: chance(0.6) ? "opportunity" : kind(), record: below(1000) });
      else if (what === "link") later.push({ op: "link", kind: chance(0.6) ? "proposal" : kind(), record: below(1000), event: below(1000) });
      else if (what === "proposal") later.push(proposalOp(from));
      else if (what === "deal") later.push(dealOp(from));
      else if (what === "enquiry") later.push(enquiryOp(from));
      else if (what === "moveDeal") later.push({ op: "moveDeal", deal: below(1000), enquiry: some(0.8) });
      else if (what === "depositRequest") later.push({ op: "depositRequest", proposal: below(1000), event: "its proposal's" });
      else later.push({ op: "moveProposal", proposal: below(1000), deal: some(0.85) });
    }
    return [first, later];
  }

  /** One copy of a shape: a venue of its own, and what has been written into it so far, in order. An event is named
   *  E0, E1, ..., an enquiry Q0, ..., a deal D0, ..., a proposal P0, ..., so that the copies of a shape can be compared. */
  interface SampleCopy {
    readonly place: Place;
    readonly events: string[];
    readonly plans: string[];
    readonly records: Readonly<Record<Kind, string[]>>;
    readonly requests: string[];
    readonly names: Map<string, string>;
  }
  const sampleCopy = async (label: string): Promise<SampleCopy> =>
    ({ place: await place(label), events: [], plans: [], records: { enquiry: [], opportunity: [], proposal: [] }, requests: [], names: new Map() });

  /** The moment of a record's minute, and the one moment at which every event the sample deletes is deleted. */
  const sampleMoment = (minute: number): string => new Date(Date.UTC(2026, 0, 5, 9, 0) + minute * 60_000).toISOString();
  const SAMPLE_DELETED_AT = "2026-02-01T00:00:00.000Z";

  /** Writes one step of a shape into a copy. A step that names the nth event, plan or record takes it round the
   *  list (n modulo its length) and does nothing when the list is empty. A row the database refuses by a rule of its
   *  own (a key, a check, a trigger) is not written: in every copy alike, as every copy is written the same. */
  async function sampleWrite(c: SampleCopy, o: SampleOp): Promise<void> {
    const venueId = c.place.venueId;
    const nth = (list: readonly string[], n: number | null): string | null => (n === null ? null : list[n % list.length] ?? null);
    const newEvent = async (deleted: boolean): Promise<string> => {
      const name = `E${String(c.events.length)}`;
      const eventId = await id("INSERT INTO events (venue_id, name, status, deleted_at) VALUES ($1, $2, 'draft', $3) RETURNING id",
        [venueId, name, deleted ? SAMPLE_DELETED_AT : null]);
      c.names.set(eventId, name);
      c.events.push(eventId);
      return eventId;
    };
    const record = (kind: Kind, letter: string): string => {
      const recordId = randomUUID();
      c.names.set(recordId, `${letter}${String(c.records[kind].length)}`);
      return recordId;
    };
    try {
      if (o.op === "event") {
        await newEvent(o.deleted);
      } else if (o.op === "plan") {
        const planId = await plan(c.place);
        c.plans.push(planId);
        for (const eventId of new Set(o.events.map((n) => nth(c.events, n)))) if (eventId !== null) await linkPlan(eventId, planId);
      } else if (o.op === "enquiry") {
        const recordId = record("enquiry", "Q");
        await q(`INSERT INTO enquiries (id, venue_id, space_id, state, name, email, event_type, configuration_id, created_at,
            first_response_at, first_response_channel, first_response_recorded_at)
          VALUES ($1, $2, $3, $4, 'TEST ONLY enquirer', $5, $6, $7, $8,
            CASE WHEN $9 THEN $8::timestamptz END, CASE WHEN $9 THEN 'email' END, CASE WHEN $9 THEN $8::timestamptz END)`,
        [recordId, venueId, c.place.room, o.state, `${recordId}@legacy.invalid`, o.eventType, nth(c.plans, o.plan), sampleMoment(o.minute), o.replied]);
        c.records.enquiry.push(recordId);
      } else if (o.op === "hold") {
        const enquiryId = nth(c.records.enquiry, o.enquiry);
        if (enquiryId !== null) await hold(c.place, enquiryId, nth(c.events, o.event) ?? await newEvent(false));
      } else if (o.op === "deal") {
        const recordId = record("opportunity", "D");
        await q(`INSERT INTO opportunities (id, venue_id, title, stage, source_enquiry_id, created_at, closed_at)
          VALUES ($1, $2, 'TEST ONLY deal', $3, $4, $5, CASE WHEN $6 THEN $5::timestamptz END)`,
        [recordId, venueId, o.stage, nth(c.records.enquiry, o.enquiry), sampleMoment(o.minute), ["won", "lost", "archived"].includes(o.stage)]);
        c.records.opportunity.push(recordId);
      } else if (o.op === "proposal") {
        const recordId = record("proposal", "P");
        await q(`INSERT INTO proposals (id, venue_id, title, status, sent_at, opportunity_id, enquiry_id, configuration_id, created_at)
          VALUES ($1, $2, 'TEST ONLY proposal', $3, CASE WHEN $8 THEN $7::timestamptz END, $4, $5, $6, $7)`,
        [recordId, venueId, o.status, nth(c.records.opportunity, o.deal), nth(c.records.enquiry, o.enquiry), nth(c.plans, o.plan),
          sampleMoment(o.minute), o.status !== "draft"]);
        c.records.proposal.push(recordId);
      } else if (o.op === "depositRequest") {
        // As the deposit route writes one (its proposal's event), or, as old rows are, naming any event or none.
        const proposalId = nth(c.records.proposal, o.proposal);
        if (proposalId !== null) {
          c.requests.push(await depositRequest(c.place, proposalId,
            o.event === "its proposal's" ? await eventOf("proposals", proposalId) : nth(c.events, o.event)));
        }
      } else if (o.op === "link") {
        const recordId = nth(c.records[o.kind], o.record), eventId = nth(c.events, o.event);
        if (recordId !== null && eventId !== null) await q(`UPDATE ${TABLE_OF[o.kind]} SET event_id = $1 WHERE id = $2 AND event_id IS NULL`, [eventId, recordId]);
      } else if (o.op === "deleteEventOf") {
        const recordId = nth(c.records[o.kind], o.record);
        if (recordId !== null) {
          await q(`UPDATE events SET deleted_at = $2 WHERE id = (SELECT event_id FROM ${TABLE_OF[o.kind]} WHERE id = $1)`, [recordId, SAMPLE_DELETED_AT]);
        }
      } else if (o.op === "moveDeal") {
        const dealId = nth(c.records.opportunity, o.deal);
        if (dealId !== null) await q("UPDATE opportunities SET source_enquiry_id = $1 WHERE id = $2", [nth(c.records.enquiry, o.enquiry), dealId]);
      } else {
        const proposalId = nth(c.records.proposal, o.proposal);
        if (proposalId !== null) await q("UPDATE proposals SET opportunity_id = $1 WHERE id = $2", [nth(c.records.opportunity, o.deal), proposalId]);
      }
    } catch (error) {
      if (!/^(23|P0)/u.test(sqlStateOf(error) ?? "")) throw error;
    }
  }

  /** How each copy stands, by its venue: every record's event and the path of its join in force, every deposit
   *  request's event, and the open questions with their candidates, in the copy's own names (an event the join made
   *  is named by the record it was made for). Read for the whole database at once. */
  async function sampleEnds(copies: readonly SampleCopy[]): Promise<Map<string, string>> {
    const madeFor = new Map((await legacy.query<{ event_id: string; subject_id: string }>(
      "SELECT event_id, subject_id FROM event_link_joins WHERE event_made AND undone_at IS NULL")).rows.map((row) => [row.event_id, row.subject_id] as const));
    const links = new Map((await legacy.query<{ id: string; event_id: string | null; path: string | null }>(`
      SELECT x.id, x.event_id, j.path FROM (
        SELECT 'enquiry' AS kind, id, event_id FROM enquiries UNION ALL SELECT 'opportunity', id, event_id FROM opportunities
        UNION ALL SELECT 'proposal', id, event_id FROM proposals UNION ALL SELECT 'deposit_request', id, event_id FROM proposal_deposit_requests) x
      LEFT JOIN event_link_joins j ON j.subject_kind = x.kind AND j.subject_id = x.id AND j.undone_at IS NULL`)).rows.map((row) => [row.id, row] as const));
    const questions = (await legacy.query<{ venue_id: string; subject_id: string; reason: string; candidate_event_ids: string[] }>(
      "SELECT venue_id, subject_id, reason, candidate_event_ids FROM event_link_reviews WHERE resolved_at IS NULL AND binding_review_id IS NULL")).rows;
    const ends = new Map<string, string>();
    for (const c of copies) {
      const eventName = (eventId: string): string => c.names.get(eventId) ?? `the one made for ${c.names.get(madeFor.get(eventId) ?? "") ?? "?"}`;
      const where = (recordId: string): string => {
        const row = links.get(recordId);
        return row === undefined || row.event_id === null ? "-" : `${eventName(row.event_id)}${row.path === null ? "" : ` (${row.path})`}`;
      };
      const records = KINDS.flatMap((kind) => c.records[kind]).map((recordId) => `${c.names.get(recordId) ?? "?"}=${where(recordId)}`);
      const requests = c.requests.map((requestId, n) => `request ${String(n)}=${where(requestId)}`);
      const listed = questions.filter((row) => row.venue_id === c.place.venueId)
        .map((row) => `${c.names.get(row.subject_id) ?? "?"} ${row.reason} (${row.candidate_event_ids.map(eventName).sort().join(", ")})`).sort();
      ends.set(c.place.venueId, `${[...records, ...requests].join(", ")} | listed ${listed.join(", ") || "none"}`);
    }
    return ends;
  }

  /** The seeds of the sample: the first twenty, and nine more picked from the first three hundred so that the
   *  checks fire. 34 and 38 meet the join's guard on a deal, and 143, 185 and 234 its guard on a proposal (4, 8 and
   *  13 of the first twenty meet the deal's too): the case pins those. 49, 100, 124 and 133 hold enquiries that
   *  wait on each other's deals; when they were picked, records of theirs were left unaccounted for with the cycle
   *  round taken out of the function. Nothing here pins that. */
  const SAMPLE_SEEDS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 34, 38, 49, 100, 124, 133, 143, 185, 234];
  /** The seeds whose shape meets each of the join's two guards (a question with the guard's words is written in one
   *  of its nights): without them the sample would not reach what it is there to defend. */
  const SAMPLE_MEETS_THE_GUARDS = { ofADeal: [4, 8, 13, 34, 38], ofAProposal: [143, 185, 234] };

  it("adds no disagreeing link, accounts for every record the rules still owe an event, and ends the three copies of a shape alike, over a seeded sample of shapes and what a later night brings", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    await before.migrateToHead();
    const shapes: Array<{ readonly seed: number; readonly nights: ReturnType<typeof sampleShape>; readonly copies: SampleCopy[] }> = [];
    for (const seed of SAMPLE_SEEDS) {
      const copies: SampleCopy[] = [];
      for (const which of ["first", "second", "third"]) copies.push(await sampleCopy(`sample ${String(seed)}, ${which} copy`));
      shapes.push({ seed, nights: sampleShape(seed), copies });
    }
    const problems: string[] = [];
    for (const [night, when] of [[0, "the first night"], [1, "a later night"]] as const) {
      for (const shape of shapes) for (const c of shape.copies) for (const o of shape.nights[night]) await sampleWrite(c, o);
      // (1) The runs add no disagreeing link. The count's own number is read before the first run and after the
      // last, over the whole database and for each shape's first copy, so a pair the shape itself wrote (a writer's
      // link, a deposit request naming another event) is not laid at the join's door.
      const countedBefore = (await readSpineInvariant(drizzle(legacy))).disagreeingLinks;
      const writtenBefore = new Map<string, number>();
      for (const shape of shapes) {
        const venueId = shape.copies[0]?.place.venueId;
        if (venueId !== undefined) writtenBefore.set(venueId, (await readSpineInvariant(drizzle(legacy), venueId)).disagreeingLinks);
      }
      await settleRings(`on the sample, ${when}`);
      const added = (await readSpineInvariant(drizzle(legacy))).disagreeingLinks - countedBefore;
      if (added !== 0) problems.push(`${when}: the runs changed the count's disagreeing links by ${String(added)}`);
      const ends = await sampleEnds(shapes.flatMap((shape) => shape.copies));
      for (const shape of shapes) {
        const [first, ...others] = shape.copies;
        if (first === undefined) throw new Error("A shape has no copy");
        // (2) Every record the count still owes an event is accounted for (silentIn), read for the shape's first
        // copy: the other two end as it does, link for link and question for question (3), and were written the same.
        const found = await silentIn(first.place.venueId, (recordId) => first.names.get(recordId) ?? recordId, writtenBefore.get(first.place.venueId));
        for (const one of found) problems.push(`seed ${String(shape.seed)}, ${when}: ${one}`);
        // (3) The copies of a shape, written into one database and settled together, end the same.
        const end = ends.get(first.place.venueId);
        for (const other of others) {
          const otherEnd = ends.get(other.place.venueId);
          if (otherEnd !== end) problems.push(`seed ${String(shape.seed)}, ${when}: two copies end otherwise: ${String(end)} AND ${String(otherEnd)}`);
        }
      }
    }
    const met = (await legacy.query<{ venue_id: string; detail: string }>(
      "SELECT venue_id, detail FROM event_link_reviews WHERE detail = ANY ($1)", [[DEAL_BESIDE_ITS_PROPOSAL, DEAL_OF_A_DELETED_EVENT]])).rows;
    const seedsMeeting = (detail: string): number[] => shapes
      .filter((shape) => shape.copies.some((c) => met.some((row) => row.venue_id === c.place.venueId && row.detail === detail))).map((shape) => shape.seed);
    expect({ problems, ofADeal: seedsMeeting(DEAL_BESIDE_ITS_PROPOSAL), ofAProposal: seedsMeeting(DEAL_OF_A_DELETED_EVENT) })
      .toEqual({ problems: [], ...SAMPLE_MEETS_THE_GUARDS });
  }, 180_000);

  // -- The release's own run, bounded -------------------------------------------------------------------------

  /** In one venue: `alone` answered enquiries with nothing else, and `withDeals` more, each with an open deal and
   *  a sent proposal under it: alone + 3 x withDeals records for the join to consider. */
  async function toConsider(p: Place, alone: number, withDeals: number): Promise<void> {
    await q(`INSERT INTO enquiries (venue_id, space_id, state, name, email, event_type, created_at,
        first_response_at, first_response_channel, first_response_recorded_at)
      SELECT $1, $2, 'under_review', 'TEST ONLY enquirer', 'consider-' || gen_random_uuid() || '@legacy.invalid', 'wedding',
        now() - make_interval(secs => g), now(), 'email', now()
      FROM generate_series(1, $3::int) g`, [p.venueId, p.room, alone + withDeals]);
    await q(`INSERT INTO opportunities (venue_id, title, stage, source_enquiry_id)
      SELECT q.venue_id, 'TEST ONLY deal', 'qualified', q.id
      FROM (SELECT id, venue_id, row_number() OVER (ORDER BY created_at, id) AS r FROM enquiries WHERE venue_id = $1) q
      WHERE q.r <= $2`, [p.venueId, withDeals]);
    await q(`INSERT INTO proposals (venue_id, title, status, sent_at, opportunity_id, enquiry_id)
      SELECT venue_id, 'TEST ONLY proposal', 'sent', now(), id, source_enquiry_id FROM opportunities WHERE venue_id = $1`, [p.venueId]);
  }

  /** A connection of the database's own pool that keeps the NOTICEs it is sent. */
  async function noticing(): Promise<{ readonly client: PoolClient; readonly notices: string[] }> {
    if (before === undefined) throw new Error("The database before the spine was not made");
    const client = await before.pool.connect();
    const notices: string[] = [];
    client.on("notice", (notice) => { notices.push(notice.message ?? ""); });
    return { client, notices };
  }

  it("joins in the migration's own run when it has at most 250 records to consider", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    const p = await place("250 records to consider");
    await toConsider(p, 100, 50);
    await before.migrateToHead();
    // All 250 joined by the migration: 150 enquiries made events, each deal and proposal joined through them.
    expect({
      joins: await count("SELECT count(*)::int AS count FROM event_link_joins WHERE venue_id = $1", [p.venueId]),
      made: await venueEvents(p.venueId),
      left: await count(`SELECT ((SELECT count(*) FROM enquiries WHERE venue_id = $1 AND event_id IS NULL)
        + (SELECT count(*) FROM opportunities WHERE venue_id = $1 AND event_id IS NULL)
        + (SELECT count(*) FROM proposals WHERE venue_id = $1 AND event_id IS NULL))::int AS count`, [p.venueId]),
    }).toEqual({ joins: 250, made: 150, left: 0 });
  }, 180_000);

  it("joins nothing in the migration's own run when it has 251 records to consider, says so, and the next run joins them all", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    const p = await place("251 records to consider");
    await toConsider(p, 101, 50);
    await before.migrateToHead();
    // The schema and both functions are there; nothing is joined, made or listed.
    expect({
      functions: (await q(`SELECT proname FROM pg_proc WHERE proname IN ('spine_join_old_records', 'spine_undo_joins') ORDER BY proname`))
        .rows.map((row) => row["proname"]),
      joins: await count("SELECT count(*)::int AS count FROM event_link_joins"),
      listed: await count("SELECT count(*)::int AS count FROM event_link_reviews WHERE binding_review_id IS NULL"),
      made: await venueEvents(p.venueId),
    }).toEqual({ functions: ["spine_join_old_records", "spine_undo_joins"], joins: 0, listed: 0, made: 0 });
    // Work its step 0 would do: an open question whose record a writer has since given an event.
    const x = await event(p, "X");
    const answered = await enquiry(p, { replied: true });
    await q("UPDATE enquiries SET event_id = $2 WHERE id = $1", [answered, x]);
    await q(`INSERT INTO event_link_reviews (venue_id, subject_kind, subject_id, reason, detail, candidate_event_ids)
      VALUES ($1, 'enquiry', $2, 'reaches_many_events', 'TEST ONLY open question.', '{}')`, [p.venueId, answered]);
    // Every table the function can write, as a fingerprint of its rows.
    const written = async (): Promise<Row | undefined> => (await q(`SELECT ${["event_link_reviews", "event_link_joins", "enquiries",
      "opportunities", "proposals", "proposal_deposit_requests", "events", "event_phases"].map((table) =>
      `(SELECT md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) FROM ${table} t) AS ${table}`).join(", ")}`)).rows[0];
    const beforeTheCall = await written();
    // The release's call, made again, says why, in a count, and changes nothing at all: not even step 0's work.
    const { client, notices } = await noticing();
    try {
      expect((await client.query("SELECT * FROM spine_join_old_records(250)")).rows[0])
        .toEqual({ joined: 0, events_made: 0, listed: 0, deals_skipped: 0 });
      expect(notices).toEqual(["spine_join_old_records: 251 records to consider, more than 250: nothing joined; the nightly run joins them"]);
    } finally {
      client.release();
    }
    expect(await written()).toEqual(beforeTheCall);
    // The nightly's call (no bound) joins all 251.
    expect(await runJoin()).toEqual({ joined: 251, events_made: 151, listed: 0, deals_skipped: 0 });
  }, 180_000);

  it("joins nothing in the migration's own run when it would read more than 1,000 quotes, says so, and joins at 1,000", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    // Three records to consider, beside 1,001 quotes on a draft enquiry (which the join never considers): every
    // left-over enquiry's worked test would read them all, in every round.
    const p = await place("1,001 quotes to read");
    await toConsider(p, 0, 1);
    const draft = await enquiry(p, { state: "draft" });
    await q(`INSERT INTO quotes (venue_id, enquiry_id, name) SELECT $1, $2, 'TEST ONLY quote' FROM generate_series(1, 1001)`,
      [p.venueId, draft]);
    await before.migrateToHead();
    expect([await count("SELECT count(*)::int AS count FROM event_link_joins"), await venueEvents(p.venueId)]).toEqual([0, 0]);
    const { client, notices } = await noticing();
    try {
      // The release's call, made again, says why, in a count.
      expect((await client.query("SELECT * FROM spine_join_old_records(250)")).rows[0])
        .toEqual({ joined: 0, events_made: 0, listed: 0, deals_skipped: 0 });
      // One quote fewer: it joins the three.
      await q("DELETE FROM quotes WHERE id = (SELECT id FROM quotes WHERE enquiry_id = $1 LIMIT 1)", [draft]);
      expect((await client.query("SELECT * FROM spine_join_old_records(250)")).rows[0])
        .toEqual({ joined: 3, events_made: 1, listed: 0, deals_skipped: 0 });
      expect(notices).toEqual([
        "spine_join_old_records: 1001 quotes to read, more than 1000: nothing joined; the nightly run joins them",
        "spine_join_old_records: 3 records to consider, at most 250: joining them now",
      ]);
    } finally {
      client.release();
    }
  }, 180_000);

  it("is dropped whole by the engineering note's rollback, as written there", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    await before.migrateToHead();
    // Step 5 of the note's rollback, its one SQL block, run as written.
    const note = (await readFile(resolve(import.meta.dirname, "../../../../docs/engineering/the-spine.md"), "utf8")).replace(/\r\n/gu, "\n");
    const step = note.indexOf("**Drop what the migration added**");
    const open = note.indexOf("```sql\n", step), close = note.indexOf("```", open + 7);
    if (step < 0 || open < 0 || close < 0) throw new Error("The note's rollback block was not found");
    await q(note.slice(open + 7, close));
    expect((await q(`SELECT
      (SELECT array_agg(proname::text ORDER BY proname) FROM pg_proc
        WHERE proname IN ('spine_join_old_records', 'spine_undo_joins', 'event_link_is_kept')) AS functions,
      to_regclass('public.event_link_joins') IS NULL AND to_regclass('public.event_link_reviews') IS NULL AS tables_gone,
      (SELECT count(*)::int FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'event_id'
        AND table_name IN ('enquiries', 'opportunities', 'proposals')) AS links,
      (SELECT count(*)::int FROM pg_constraint WHERE conname = 'opportunities_id_venue_unique') AS deals_key`)).rows[0])
      // The deals' key stays: the calls and notes kept on a deal are held to its venue by it.
      .toEqual({ functions: null, tables_gone: true, links: 0, deals_key: 1 });
  }, 180_000);

  it("counts exactly what its three loops read: the same predicates in its text, and as many records as a run then joins", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    await before.migrateToHead();
    // In its text: each loop's WHERE, and the count's, are one predicate (comments and spacing aside; the deals'
    // loop also skips the deals whose update gave up earlier in the run, none when the count is taken).
    const [fn] = (await q("SELECT prosrc FROM pg_proc WHERE proname = 'spine_join_old_records'")).rows;
    const text = String(fn?.["prosrc"]).replace(/--[^\n]*/gu, " ").replace(/\s+/gu, " ");
    const enquiries = `q."event_id" IS NULL AND q."state" <> 'draft' AND (q."event_type" IS NULL OR btrim(q."event_type", js_whitespace) <> ALL (non_booking_enquiry_types))`;
    const deals = `o."deleted_at" IS NULL AND o."event_id" IS NULL`;
    const proposals = `p."deleted_at" IS NULL AND p."event_id" IS NULL`;
    expect({
      enquiriesLoop: text.includes(`FROM "enquiries" q WHERE ${enquiries} ORDER BY q."created_at", q."id"`),
      enquiriesCount: text.includes(`(SELECT count(*) FROM "enquiries" q WHERE ${enquiries})`),
      dealsLoop: text.includes(`FROM "opportunities" o WHERE ${deals} AND o."id" <> ALL (v_waited) ORDER BY o."created_at", o."id"`),
      dealsCount: text.includes(`(SELECT count(*) FROM "opportunities" o WHERE ${deals})`),
      proposalsLoop: text.includes(`FROM "proposals" p WHERE ${proposals} ORDER BY p."created_at", p."id"`),
      proposalsCount: text.includes(`(SELECT count(*) FROM "proposals" p WHERE ${proposals})`),
    }).toEqual({ enquiriesLoop: true, enquiriesCount: true, dealsLoop: true, dealsCount: true, proposalsLoop: true, proposalsCount: true });

    // In a run: eight records the run joins, each read by a loop; beside them, rows a loop would join if it read
    // them, which the count must leave out as the loops do.
    const p = await place("what the loops read");
    await toConsider(p, 3, 1);
    const y = await event(p, "Y");
    const toY = await plan(p);
    await linkPlan(y, toY);
    const dealOfNone = await deal(p, { stage: "qualified" });
    await proposal(p, { dealId: dealOfNone, plan: toY });
    await enquiry(p, { state: "draft", replied: true });
    await enquiry(p, { replied: true, eventType: "venue-access" });
    const linked = await enquiry(p, { replied: true });
    await q("UPDATE enquiries SET event_id = $2 WHERE id = $1", [linked, y]);
    const gone = await deal(p, { stage: "qualified" });
    await q("UPDATE opportunities SET deleted_at = now() WHERE id = $1", [gone]);
    await proposal(p, { deleted: true });
    const { client, notices } = await noticing();
    try {
      const ran = (await client.query("SELECT * FROM spine_join_old_records(1000)")).rows[0];
      expect(notices).toEqual(["spine_join_old_records: 8 records to consider, at most 1000: joining them now"]);
      expect(ran).toEqual({ joined: 8, events_made: 4, listed: 0, deals_skipped: 0 });
    } finally {
      client.release();
    }
  }, 180_000);

  it("breaks a tie of age by id: of two open deals made at the same moment for one event, and of two enquiries made at the same moment waiting on each other's deal, the one with the smaller id goes first", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    const at = "2026-01-05T09:00:00.000Z";
    const pair = (): readonly [small: string, big: string] => {
      const [a, b] = [randomUUID(), randomUUID()].sort();
      if (a === undefined || b === undefined) throw new Error("No ids");
      return [a, b];
    };
    // Rows written larger id first, so a read in the order written would pick the other one.
    const enquiryAt = async (p: Place, enquiryId: string): Promise<void> => {
      await q(`INSERT INTO enquiries (id, venue_id, space_id, state, name, email, event_type, created_at,
          first_response_at, first_response_channel, first_response_recorded_at)
        VALUES ($1, $2, $3, 'under_review', 'TEST ONLY enquirer', $4, 'wedding', $5, $5, 'email', $5)`,
      [enquiryId, p.venueId, p.room, `${enquiryId}@legacy.invalid`, at]);
    };
    const dealAt = async (p: Place, dealId: string, enquiryId: string): Promise<void> => {
      await q(`INSERT INTO opportunities (id, venue_id, title, stage, source_enquiry_id, created_at)
        VALUES ($1, $2, 'TEST ONLY deal', 'qualified', $3, $4)`, [dealId, p.venueId, enquiryId, at]);
    };
    // Two open deals of an enquiry held in Y, made at the same moment.
    const held = await place("two open deals made at the same moment");
    const y = await event(held, "Y");
    const heldEnquiry = await enquiry(held);
    await hold(held, heldEnquiry, y);
    const [smallDeal, bigDeal] = pair();
    await dealAt(held, bigDeal, heldEnquiry);
    await dealAt(held, smallDeal, heldEnquiry);
    // Two enquiries made at the same moment, each with an open deal and a proposal under the other's.
    const waiting = await place("two enquiries made at the same moment");
    const [small, big] = pair();
    await enquiryAt(waiting, big);
    await enquiryAt(waiting, small);
    const [smallsDeal, bigsDeal] = [randomUUID(), randomUUID()];
    await dealAt(waiting, bigsDeal, big);
    await dealAt(waiting, smallsDeal, small);
    const smallsProposal = await proposal(waiting, { dealId: bigsDeal, enquiryId: small });
    const bigsProposal = await proposal(waiting, { dealId: smallsDeal, enquiryId: big });
    await before.migrateToHead();
    const reasonsOf = async (subjectId: string): Promise<unknown[]> =>
      (await q("SELECT reason FROM event_link_reviews WHERE subject_id = $1", [subjectId])).rows.map((row) => row["reason"]);
    expect({
      smallDeal: [await eventOf("opportunities", smallDeal), await reasonsOf(smallDeal)],
      bigDeal: [await eventOf("opportunities", bigDeal), await reasonsOf(bigDeal)],
      small: await joinOf("enquiry", small), big: await joinOf("enquiry", big),
      sameEvent: (await eventOf("enquiries", small)) === (await eventOf("enquiries", big)),
      smallsDeal: await joinOf("opportunity", smallsDeal), bigsDeal: [await eventOf("opportunities", bigsDeal), await reasonsOf(bigsDeal)],
      bigsProposal: await joinOf("proposal", bigsProposal), smallsProposal: await eventOf("proposals", smallsProposal),
    }).toEqual({
      smallDeal: [y, []], bigDeal: [null, ["second_open_deal"]],
      small: ["new_event", true], big: ["proposal", false], sameEvent: true,
      smallsDeal: ["enquiry", false], bigsDeal: [null, ["second_open_deal"]],
      bigsProposal: ["deal", false], smallsProposal: null,
    });
  }, 180_000);

  it("joins a chain of records linked through proposals one link a round, ten rounds a run, and finishes it in the next run", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    // An enquiry held in E with a lost deal; then eleven links, each a withdrawn enquiry named by a declined
    // proposal under the deal before it, with a lost deal of its own.
    const p = await place("a chain of eleven links");
    const e = await event(p, "Where the chain starts");
    const first = await enquiry(p);
    await hold(p, first, e);
    const enquiries = [first], deals = [await deal(p, { stage: "lost", enquiryId: first })], proposals: string[] = [];
    for (let link = 0; link < 11; link += 1) {
      const next = await enquiry(p, { state: "withdrawn" });
      const under = deals[link];
      if (under === undefined) throw new Error("The chain lost a deal");
      proposals.push(await proposal(p, { status: "declined", dealId: under, enquiryId: next }));
      enquiries.push(next);
      deals.push(await deal(p, { stage: "lost", enquiryId: next }));
    }
    const onE = async (table: LinkedTable, ids: readonly string[]): Promise<number> =>
      count(`SELECT count(*)::int AS count FROM ${table} WHERE id = ANY($1::uuid[]) AND event_id = $2`, [ids, e]);
    const reached = async () => ({ enquiries: await onE("enquiries", enquiries), deals: await onE("opportunities", deals),
      proposals: await onE("proposals", proposals) });

    // The migration's run: each round joins one more link, and the tenth round is its last.
    await before.migrateToHead();
    expect(await reached()).toEqual({ enquiries: 10, deals: 10, proposals: 10 });
    // The next run finishes the chain; the one after changes nothing.
    expect(await runJoin()).toEqual({ joined: 5, events_made: 0, listed: 0, deals_skipped: 0 });
    expect(await reached()).toEqual({ enquiries: 12, deals: 12, proposals: 11 });
    expect(await runJoin()).toEqual({ joined: 0, events_made: 0, listed: 0, deals_skipped: 0 });
  }, 180_000);

  // -- The undo --------------------------------------------------------------

  type Restorable = Record<"enquiries" | "opportunities" | "proposals" | "depositRequests" | "events" | "phases", Row[]>;
  const RECORD_TABLES = ["enquiries", "opportunities", "proposals", "depositRequests"] as const;

  /** Every link, event and phase; read the same way before the links exist (a link then reads null) and after. */
  async function restorable(): Promise<Restorable> {
    const links = async (table: string): Promise<Row[]> =>
      (await q(`SELECT id, to_jsonb(t) ->> 'event_id' AS event_id FROM ${table} t ORDER BY id`)).rows;
    return {
      enquiries: await links("enquiries"),
      opportunities: await links("opportunities"),
      proposals: await links("proposals"),
      depositRequests: await links("proposal_deposit_requests"),
      events: (await q("SELECT id, status, updated_at, deleted_at FROM events ORDER BY id")).rows,
      phases: (await q("SELECT id, event_id FROM event_phases ORDER BY id")).rows,
    };
  }

  /** Each record's event, an event the join made being named by the first record on it, so two runs of the join compare. */
  function shape(s: Restorable, existing: ReadonlySet<string>, leave: string): Array<readonly [string, string | null]> {
    const text = (value: unknown): string => {
      if (typeof value !== "string") throw new Error("Expected an id");
      return value;
    };
    const keyed = RECORD_TABLES.flatMap((table) => s[table].map((row) =>
      [`${table}:${text(row["id"])}`, row["event_id"] === null ? null : text(row["event_id"])] as const));
    const firstOn = new Map<string, string>();
    for (const [key, eventId] of keyed) {
      if (eventId !== null && !existing.has(eventId) && !firstOn.has(eventId)) firstOn.set(eventId, key);
    }
    return keyed.filter(([key]) => key !== `proposals:${leave}`)
      .map(([key, eventId]) => [key, eventId === null || existing.has(eventId) ? eventId : `made, first with ${firstOn.get(eventId) ?? "?"}`]);
  }

  it("undoes its own joins row for row, and leaves what a person changed", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    const mixedPlace = await place("undo mixed"), cleanPlace = await place("undo clean");
    const mixed = mixedPlace.venueId;
    // The cases of the first test.
    await caseA(mixedPlace);
    const b = await caseB(mixedPlace);
    await caseC(mixedPlace);
    await enquiry(mixedPlace, { state: "submitted" });
    await enquiry(mixedPlace, { state: "rejected", replied: true });
    const f = await caseF(mixedPlace);
    await caseG(mixedPlace);
    await caseH(mixedPlace);
    const i = await caseI(mixedPlace), j = await caseJ(mixedPlace);
    await caseK(mixedPlace, true);
    await caseL(mixedPlace);
    await caseM(mixedPlace);
    await caseN(mixedPlace);
    await caseO(mixedPlace);
    await caseP(mixedPlace);
    await caseR(mixedPlace, true);
    await caseR(mixedPlace, false);
    await caseA(cleanPlace);
    await caseB(cleanPlace);
    await caseF(cleanPlace);
    await caseI(cleanPlace);
    await caseK(cleanPlace, false);
    const untouched = await restorable();
    const existing = new Set(untouched.events.map((row) => String(row["id"])));

    await before.migrateToHead();
    const joined = await restorable();
    const listed = await openReviews(mixed);
    const inForce = await count("SELECT count(*)::int AS count FROM event_link_joins WHERE undone_at IS NULL");
    const made = await count("SELECT count(*)::int AS count FROM event_link_joins WHERE undone_at IS NULL AND event_made");
    const iOpenEvent = await eventOf("opportunities", i.open);
    if (iOpenEvent === null) throw new Error("I's open deal was given no event");
    expect(made).toBeGreaterThan(1);

    // A person moves one joined proposal to an event of their own, and links a floor plan to the event
    // the join made for I's open deal.
    const otherEvent = await event(mixedPlace, "Made by a person");
    await q("UPDATE proposals SET event_id = $1 WHERE id = $2", [otherEvent, j.oneLink]);
    await linkPlan(iOpenEvent, await plan(mixedPlace));

    // The undo, in a transaction of the caller's: once it returns, the link rule is back in force there.
    const client = await legacy.connect();
    try {
      await client.query("BEGIN");
      // Left: the proposal a person moved, and the one join to the made event a plan is now linked to.
      expect((await client.query<Row>("SELECT * FROM spine_undo_joins()")).rows[0])
        .toEqual({ emptied: inForce - 2, events_removed: made - 1, left_alone: 2 });
      expect((await client.query<Row>("SELECT current_setting('venviewer.undo_event_links', true) AS setting")).rows[0]?.["setting"])
        .not.toBe("on");
      await client.query("SAVEPOINT emptying");
      await expect(client.query("UPDATE proposals SET event_id = NULL WHERE id = $1", [j.oneLink])).rejects.toThrow(/cannot be removed/);
      await client.query("ROLLBACK TO SAVEPOINT emptying");
      await client.query("COMMIT");
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }

    // The two left alone, with their joins in force; I's event kept whole, not orphaned.
    expect(await eventOf("proposals", j.oneLink)).toBe(otherEvent);
    expect(await eventOf("opportunities", i.open)).toBe(iOpenEvent);
    expect(await phaseCount(iOpenEvent)).toBe(8);
    expect([await joinOf("proposal", j.oneLink), await joinOf("opportunity", i.open)]).toEqual([["plan_link", false], ["new_event", true]]);
    expect(await count("SELECT count(*)::int AS count FROM event_link_joins WHERE undone_at IS NULL")).toBe(2);
    // Everything else is as it was before the migration, row for row: every link, every event, every phase.
    const withoutThose = (s: Restorable): Restorable => ({
      ...s,
      proposals: s.proposals.filter((row) => row["id"] !== j.oneLink),
      opportunities: s.opportunities.filter((row) => row["id"] !== i.open),
      events: s.events.filter((row) => row["id"] !== otherEvent && row["id"] !== iOpenEvent),
      phases: s.phases.filter((row) => row["event_id"] !== iOpenEvent),
    });
    expect(withoutThose(await restorable())).toEqual(withoutThose(untouched));
    // The open questions the join wrote are gone; the copies of October's list stay.
    expect(await openReviews(mixed)).toEqual([]);
    expect(await copiedReviewCount(mixed)).toBe(2);

    // The join can be run again afterwards and lands where it did; the two left alone stay where they are.
    expect(await runJoin()).toEqual({ joined: inForce - 2, events_made: made - 1, listed: listed.length, deals_skipped: 0 });
    expect(shape(await restorable(), existing, j.oneLink)).toEqual(shape(joined, existing, j.oneLink));
    expect(await openReviews(mixed)).toEqual(listed);
    expect([await eventOf("enquiries", b.enquiry), await eventOf("enquiries", f.enquiry)]).toEqual([b.event, f.event]);
  }, 180_000);

  it("keeps a record's link while a join of it stands: an event row a joined enquiry, deal or proposal names cannot be deleted, their links cannot be emptied, and the undo, the one place an event row is deleted, leaves no join in force for a record it emptied, a deposit request's included", async () => {
    if (before === undefined) throw new Error("The database before the spine was not made");
    // The join records each join once (event_link_joins, one row in force for a record) and would fail on a second
    // row in force for a record whose link had been emptied behind it. Nothing empties one: here, why.
    const p = await place("a link stands while its join does");
    // Four records, each given an event of its own that nothing else names: a worked enquiry, an open deal of no
    // enquiry, a sent proposal, and an accepted proposal whose deposit request in force names no event.
    const worked = await enquiry(p, { replied: true });
    const open = await deal(p, { stage: "qualified" });
    const sent = await proposal(p, { status: "sent" });
    const accepted = await proposal(p, { status: "accepted" });
    const request = await depositRequest(p, accepted, null);
    await before.migrateToHead();
    /** Joins in force for a record whose own link is empty (or that is gone). */
    const inForceWithNoLink = (): Promise<number> => count(`SELECT count(*)::int AS count FROM event_link_joins j
      WHERE j.undone_at IS NULL AND (CASE j.subject_kind
        WHEN 'enquiry' THEN (SELECT x.event_id FROM enquiries x WHERE x.id = j.subject_id)
        WHEN 'opportunity' THEN (SELECT x.event_id FROM opportunities x WHERE x.id = j.subject_id)
        WHEN 'proposal' THEN (SELECT x.event_id FROM proposals x WHERE x.id = j.subject_id)
        ELSE (SELECT x.event_id FROM proposal_deposit_requests x WHERE x.id = j.subject_id) END) IS NULL`);
    const records = [["enquiries", worked], ["opportunities", open], ["proposals", sent], ["proposals", accepted]] as const;
    const links = async (): Promise<Array<string | null>> => {
      const read: Array<string | null> = [];
      for (const [table, recordId] of records) read.push(await eventOf(table, recordId));
      return [...read, await depositEvent(request)];
    };
    const joined = await links();
    expect(joined.every((eventId) => eventId !== null)).toBe(true);
    expect([new Set(joined).size, joined[3] === joined[4]]).toEqual([4, true]);
    // The event row a joined record names cannot be deleted (each link's key restricts it), and the link cannot be
    // emptied (the link rule). The deposit request's own key would empty its link with the event; its event is its
    // proposal's, whose key refuses first, and the refused statement changes nothing.
    for (const [table, recordId] of records) {
      await expect(q("DELETE FROM events WHERE id = $1", [await eventOf(table, recordId)])).rejects.toThrow(new RegExp(`${table}_event_venue_fk`, "u"));
      await expect(q(`UPDATE ${table} SET event_id = NULL WHERE id = $1`, [recordId])).rejects.toThrow(/cannot be removed/u);
    }
    expect(await links()).toEqual(joined);
    expect(await inForceWithNoLink()).toBe(0);
    // The undo empties each link and stamps its join undone together; then, alone in the code, it deletes event rows.
    expect((await q("SELECT * FROM spine_undo_joins()")).rows[0]).toEqual({ emptied: 5, events_removed: 4, left_alone: 0 });
    expect(await links()).toEqual([null, null, null, null, null]);
    expect(await inForceWithNoLink()).toBe(0);
    // So the join runs again cleanly and records each join again: one row in force for the deposit request, one undone.
    expect(await runJoin()).toEqual({ joined: 5, events_made: 4, listed: 0, deals_skipped: 0 });
    expect((await q(`SELECT count(*) FILTER (WHERE undone_at IS NULL)::int AS in_force, count(*) FILTER (WHERE undone_at IS NOT NULL)::int AS undone
      FROM event_link_joins WHERE subject_kind = 'deposit_request' AND subject_id = $1`, [request])).rows[0]).toEqual({ in_force: 1, undone: 1 });
    expect(await inForceWithNoLink()).toBe(0);
  }, 180_000);
});

describe.skipIf(target === undefined)("the spine: the join beside a live writer", () => {
  let spine: SpineDatabase | undefined;
  let pool: Pool;

  beforeAll(async () => {
    spine = await openSpineDatabase("links_join_beside_writer");
    pool = spine.pool;
  }, 180_000);
  afterAll(async () => { await spine?.close(); });

  /** A connection of its own whose lock waits give up after three seconds, so a wait fails rather than hangs. */
  async function connection(): Promise<PoolClient> {
    const client = await pool.connect();
    await client.query("SET lock_timeout = '3s'");
    return client;
  }

  async function replied(enquiryId: string): Promise<void> {
    await pool.query(`UPDATE enquiries SET first_response_at = created_at, first_response_channel = 'email',
      first_response_recorded_at = created_at WHERE id = $1`, [enquiryId]);
  }

  /**
   * True as soon as the backend is seen waiting for a lock; false once `finished` says its statement
   * is over without that having been seen. The join's bounded wait lasts 100 ms, so a runner that
   * stalls past it misses the wait: the caller then tries again rather than failing.
   */
  async function waitingOnALock(pid: number, finished: () => boolean): Promise<boolean> {
    for (let tries = 0; tries < 600; tries += 1) {
      const [row] = (await pool.query<{ waiting: boolean }>(
        "SELECT wait_event_type = 'Lock' AS waiting FROM pg_stat_activity WHERE pid = $1", [pid])).rows;
      if (row?.waiting === true) return true;
      if (finished()) return false;
      await new Promise((done) => setTimeout(done, 5));
    }
    return false;
  }

  /** An enquiry with a hold in the event (so the join joins it there first) and an open deal of it. */
  async function heldWithDeal(v: { readonly venueId: string; readonly rooms: { readonly hall: string } }, eventId: string) {
    const enquiryId = await enquiryIn(pool, v.venueId, "under_review");
    await pool.query(`INSERT INTO bookings (venue_id, space_id, event_id, enquiry_id, kind, status, title, starts_at, ends_at)
      VALUES ($1, $2, $3, $4, 'hold', 'active', 'Held date', now() + interval '400 days', now() + interval '400 days 4 hours')`,
    [v.venueId, v.rooms.hall, eventId, enquiryId]);
    return { enquiryId, deal: await dealIn(pool, v.venueId, "new", enquiryId) };
  }

  const reviewsOf = async (subjectId: string): Promise<Row[]> =>
    (await pool.query<Row>("SELECT reason, candidate_event_ids FROM event_link_reviews WHERE subject_id = $1", [subjectId])).rows;
  const linkOf = async (table: LinkedTable, id: string): Promise<unknown> =>
    (await pool.query<Row>(`SELECT event_id FROM ${table} WHERE id = $1`, [id])).rows[0]?.["event_id"];
  const runOn = async (client: PoolClient): Promise<Row | undefined> =>
    (await client.query<Row>("SELECT * FROM spine_join_old_records()")).rows[0];

  it("leaves a row a writer holds to the next run, and does not wait for it", async () => {
    const v = await venueIn(pool, "join beside a writer");
    const free = await enquiryIn(pool, v.venueId, "under_review"), held = await enquiryIn(pool, v.venueId, "under_review");
    await replied(free);
    await replied(held);
    const writer = await pool.connect(), join = await connection();
    try {
      await writer.query("BEGIN");
      await writer.query("SELECT id FROM enquiries WHERE id = $1 FOR NO KEY UPDATE", [held]);
      expect(await joinWatched(join)).toEqual({ result: { joined: 1, events_made: 1, listed: 0, deals_skipped: 0 }, waited: false });
      expect((await pool.query("SELECT id, event_id IS NOT NULL AS joined FROM enquiries WHERE id = ANY($1) ORDER BY id", [[free, held]])).rows)
        .toEqual([{ id: free, joined: true }, { id: held, joined: false }].sort((x, y) => (x.id < y.id ? -1 : 1)));
      await writer.query("COMMIT");
      expect((await join.query("SELECT * FROM spine_join_old_records()")).rows[0]).toEqual({ joined: 1, events_made: 1, listed: 0, deals_skipped: 0 });
      expect((await pool.query("SELECT event_id FROM enquiries WHERE id = $1", [held])).rows[0]?.["event_id"]).not.toBeNull();
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
      join.release();
    }
  }, 60_000);

  it("waits only a moment for a writer's open deal on the same event, holds the event only as a key share, and lists the deal next run", async () => {
    const v = await venueIn(pool, "open deal beside a writer");
    const x = await eventIn(pool, v.venueId, "X");
    const { enquiryId, deal: mine } = await heldWithDeal(v, x);
    const writer = await connection(), join = await connection();
    try {
      await writer.query("BEGIN");
      await writer.query("INSERT INTO opportunities (venue_id, title, stage, event_id) VALUES ($1, 'The writer''s deal', 'qualified', $2)",
        [v.venueId, x]);
      // The join's transaction is kept open, so every lock it took is still held below.
      await join.query("BEGIN");
      const started = Date.now();
      expect(await runOn(join)).toEqual({ joined: 1, events_made: 0, listed: 0, deals_skipped: 1 });
      // Its deal update gave up on the uncommitted deal after 100 ms (once in the run: a deal that gave
      // up is not tried again in it), not after the connection's three seconds.
      expect(Date.now() - started).toBeLessThan(2_500);
      // The writer takes its event last, as writers do: the join holds nothing that waits it.
      await writer.query("SELECT id FROM events WHERE id = $1 FOR NO KEY UPDATE NOWAIT", [x]);
      await writer.query("COMMIT");
      await join.query("COMMIT");
    } finally {
      await writer.query("ROLLBACK");
      await join.query("ROLLBACK");
      writer.release();
      join.release();
    }
    expect([await linkOf("enquiries", enquiryId), await linkOf("opportunities", mine), await reviewsOf(mine)]).toEqual([x, null, []]);
    expect((await pool.query<Row>("SELECT * FROM spine_join_old_records()")).rows[0]).toEqual({ joined: 0, events_made: 0, listed: 1, deals_skipped: 0 });
    expect(await reviewsOf(mine)).toEqual([{ reason: "second_open_deal", candidate_event_ids: [x] }]);
  }, 60_000);

  it("is never half of a deadlock with a writer that takes the event FOR UPDATE after putting an open deal on it", async () => {
    const v = await venueIn(pool, "event taken for update beside the join");
    const x = await eventIn(pool, v.venueId, "X");
    const { enquiryId, deal: mine } = await heldWithDeal(v, x);
    // The join must be seen inside its 100 ms wait. A runner that stalls past it misses the wait;
    // both transactions are then rolled back (the fixture rows were committed before) and the case
    // runs again, up to three times. It fails only if the wait is never seen.
    let seen = false;
    for (let attempt = 1; attempt <= 3 && !seen; attempt += 1) {
      const writer = await connection(), join = await connection();
      try {
        const pid = (await join.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
        if (pid === undefined) throw new Error("No backend");
        await writer.query("BEGIN");
        await writer.query("INSERT INTO opportunities (venue_id, title, stage, event_id) VALUES ($1, 'The writer''s deal', 'qualified', $2)",
          [v.venueId, x]);
        await join.query("BEGIN");
        let finished = false;
        const running = runOn(join).finally(() => { finished = true; });
        // Failures are read where these are awaited below, not reported twice.
        running.catch(() => undefined);
        seen = await waitingOnALock(pid, () => finished);
        if (!seen) {
          // Missed: let the run end, then roll both back (below) and try again.
          await running.catch(() => undefined);
          continue;
        }
        // While the join waits for the writer's deal, the writer asks for the event FOR UPDATE, which waits
        // for the join's key share: a ring, until the join's bounded wait gives up.
        const taking = writer.query("SELECT id FROM events WHERE id = $1 FOR UPDATE", [x]);
        taking.catch(() => undefined);
        expect(await running).toEqual({ joined: 1, events_made: 0, listed: 0, deals_skipped: 1 });
        await join.query("COMMIT");
        expect((await taking).rows).toEqual([{ id: x }]);
        await writer.query("COMMIT");
      } finally {
        await writer.query("ROLLBACK");
        await join.query("ROLLBACK");
        writer.release();
        join.release();
      }
    }
    if (!seen) throw new Error("The join was never seen waiting, in three tries");
    expect([await linkOf("enquiries", enquiryId), await linkOf("opportunities", mine), await reviewsOf(mine)]).toEqual([x, null, []]);
    expect((await pool.query<Row>("SELECT * FROM spine_join_old_records()")).rows[0]).toEqual({ joined: 0, events_made: 0, listed: 1, deals_skipped: 0 });
    expect(await reviewsOf(mine)).toEqual([{ reason: "second_open_deal", candidate_event_ids: [x] }]);
  }, 60_000);

  it("invents nothing for an enquiry whose held dates sit in an event a writer holds, and joins it and its deal there after", async () => {
    const v = await venueIn(pool, "held event beside the join");
    const z = await eventIn(pool, v.venueId, "Z");
    const { enquiryId, deal: mine } = await heldWithDeal(v, z);
    const writer = await connection(), join = await connection();
    try {
      await writer.query("BEGIN");
      await writer.query("SELECT id FROM events WHERE id = $1 FOR UPDATE", [z]);
      expect(await joinWatched(join)).toEqual({ result: { joined: 0, events_made: 0, listed: 0, deals_skipped: 0 }, waited: false });
      expect([await linkOf("enquiries", enquiryId), await linkOf("opportunities", mine), await reviewsOf(enquiryId), await reviewsOf(mine)])
        .toEqual([null, null, [], []]);
      await writer.query("COMMIT");
      expect(await runOn(join)).toEqual({ joined: 2, events_made: 0, listed: 0, deals_skipped: 0 });
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
      join.release();
    }
    expect([await linkOf("enquiries", enquiryId), await linkOf("opportunities", mine)]).toEqual([z, z]);
  }, 60_000);

  it("invents nothing for an open deal whose enquiry's sent proposal reaches, by its floor plan, an event a writer holds, and joins all three there after", async () => {
    const v = await venueIn(pool, "a proposal's plan reaches a held event");
    const y = await eventIn(pool, v.venueId, "Y");
    const [plan] = (await pool.query<{ id: string }>(
      "INSERT INTO configurations (space_id, venue_id, name, layout_style) VALUES ($1, $2, 'Fixture plan', 'dinner-rounds') RETURNING id",
      [v.rooms.hall, v.venueId])).rows;
    if (plan === undefined) throw new Error("Plan fixture missing");
    await pool.query("INSERT INTO event_configuration_links (event_id, configuration_id, link_type) VALUES ($1, $2, 'source_configuration')",
      [y, plan.id]);
    // The enquiry has nothing of its own in an event; only its sent proposal's plan reaches Y.
    const enquiryId = await enquiryIn(pool, v.venueId, "under_review");
    const sent = await proposalIn(pool, v.venueId, "sent", { enquiryId, configurationId: plan.id });
    const mine = await dealIn(pool, v.venueId, "new", enquiryId);
    const writer = await connection(), join = await connection();
    try {
      await writer.query("BEGIN");
      await writer.query("SELECT id FROM events WHERE id = $1 FOR UPDATE", [y]);
      // Step 1 cannot take Y; the deal then waits for its enquiry (the reach
      // read on the enquiry's proposals), and makes no event for it.
      expect(await joinWatched(join)).toEqual({ result: { joined: 0, events_made: 0, listed: 0, deals_skipped: 0 }, waited: false });
      expect([await linkOf("enquiries", enquiryId), await linkOf("opportunities", mine), await linkOf("proposals", sent),
        await reviewsOf(enquiryId), await reviewsOf(mine), await reviewsOf(sent)]).toEqual([null, null, null, [], [], []]);
      await writer.query("COMMIT");
      expect(await runOn(join)).toEqual({ joined: 3, events_made: 0, listed: 0, deals_skipped: 0 });
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
      join.release();
    }
    expect([await linkOf("enquiries", enquiryId), await linkOf("opportunities", mine), await linkOf("proposals", sent)]).toEqual([y, y, y]);
  }, 60_000);

  it("counts a proposal's deal of another venue as none: it neither copies that deal's occasion, nor waits for it, nor locks it", async () => {
    const mine = await venueIn(pool, "a proposal naming another venue's deal"), theirs = await venueIn(pool, "the other venue's deals");
    // A lost deal of the other venue with an occasion of its own: the event made for the proposal does not take it.
    const lost = await dealIn(pool, theirs.venueId, "lost");
    await pool.query("UPDATE opportunities SET event_type = 'TEST ONLY the other venue''s occasion' WHERE id = $1", [lost]);
    const copies = await proposalIn(pool, mine.venueId, "sent", { opportunityId: lost });
    // An open deal of the other venue that this run leaves with no event (it is listed): the proposal does not wait for it.
    const listed = await dealIn(pool, theirs.venueId, "qualified");
    await insertReview(pool, { venue_id: theirs.venueId, subject_kind: "opportunity", subject_id: listed, reason: "reaches_many_events",
      detail: "TEST ONLY listed." });
    const waits = await proposalIn(pool, mine.venueId, "sent", { opportunityId: listed });
    // A deal of the other venue a writer holds while the join runs: the proposal does not try to lock it.
    const held = await dealIn(pool, theirs.venueId, "lost");
    const locks = await proposalIn(pool, mine.venueId, "sent", { opportunityId: held });
    const writer = await pool.connect(), join = await connection();
    try {
      await writer.query("BEGIN");
      await writer.query("SELECT id FROM opportunities WHERE id = $1 FOR NO KEY UPDATE", [held]);
      expect((await joinWatched(join)).waited).toBe(false);
      await writer.query("COMMIT");
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
      join.release();
    }
    // Each proposal has an event of its own venue made for it, with no occasion: another venue's deal counts as none.
    const made = async (proposalId: string): Promise<Row | undefined> => (await pool.query<Row>(`SELECT e.venue_id, e.event_type,
        (SELECT j.event_made FROM event_link_joins j WHERE j.subject_kind = 'proposal' AND j.subject_id = p.id AND j.undone_at IS NULL) AS made
      FROM proposals p JOIN events e ON e.id = p.event_id WHERE p.id = $1`, [proposalId])).rows[0];
    expect({ copies: await made(copies), waits: await made(waits), locks: await made(locks) }).toEqual({
      copies: { venue_id: mine.venueId, event_type: null, made: true },
      waits: { venue_id: mine.venueId, event_type: null, made: true },
      locks: { venue_id: mine.venueId, event_type: null, made: true },
    });
    // The other venue's deals are untouched.
    expect([await linkOf("opportunities", lost), await linkOf("opportunities", listed), await linkOf("opportunities", held)]).toEqual([null, null, null]);
  }, 60_000);

  // -- What the join decides about a record from its enquiry is read under a lock on that enquiry ------------

  /** Runs the join on `client` while another connection watches its backend the whole time: whether it was
   *  ever seen with a lock not granted (in pg_locks) or waiting for one (in pg_stat_activity). */
  async function joinWatched(client: PoolClient): Promise<{ readonly result: Row | undefined; readonly waited: boolean }> {
    const pid = (await client.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
    if (pid === undefined) throw new Error("No backend");
    let finished = false;
    const running = runOn(client).finally(() => { finished = true; });
    running.catch(() => undefined);
    let waited = false;
    while (!finished) {
      const [row] = (await pool.query<{ waiting: boolean }>(`SELECT EXISTS (SELECT 1 FROM pg_locks WHERE pid = $1 AND NOT granted)
        OR coalesce((SELECT wait_event_type = 'Lock' FROM pg_stat_activity WHERE pid = $1), false) AS waiting`, [pid])).rows;
      if (row?.waiting === true) waited = true;
      await new Promise((done) => setTimeout(done, 2));
    }
    return { result: await running, waited };
  }

  /** A plan linked to the event given. */
  async function planTo(v: { readonly venueId: string; readonly rooms: { readonly hall: string } }, eventId: string): Promise<string> {
    const [plan] = (await pool.query<{ id: string }>(
      "INSERT INTO configurations (space_id, venue_id, name, layout_style) VALUES ($1, $2, 'Fixture plan', 'dinner-rounds') RETURNING id",
      [v.rooms.hall, v.venueId])).rows;
    if (plan === undefined) throw new Error("Plan fixture missing");
    await pool.query("INSERT INTO event_configuration_links (event_id, configuration_id, link_type) VALUES ($1, $2, 'source_configuration')",
      [eventId, plan.id]);
    return plan.id;
  }

  /** An answered enquiry (of the type given) with an open deal, whose sent proposal names only the deal and
   *  reaches Y by its plan; and an event X the enquiry is not in. */
  async function dealReachingY(label: string, eventType = "wedding") {
    const v = await venueIn(pool, label);
    const x = await eventIn(pool, v.venueId, "X"), y = await eventIn(pool, v.venueId, "Y");
    const enquiryId = await enquiryIn(pool, v.venueId, "under_review", eventType);
    await replied(enquiryId);
    const deal = await dealIn(pool, v.venueId, "qualified", enquiryId);
    const proposal = await proposalIn(pool, v.venueId, "sent", { opportunityId: deal, configurationId: await planTo(v, y) });
    return { v, x, y, enquiryId, deal, proposal };
  }

  /** Whether `other` can take the enquiry FOR NO KEY UPDATE at once: false when a lock on it is held. */
  async function canTake(other: PoolClient, enquiryId: string): Promise<boolean> {
    await other.query("SAVEPOINT asking");
    try {
      await other.query("SELECT id FROM enquiries WHERE id = $1 FOR NO KEY UPDATE NOWAIT", [enquiryId]);
      await other.query("RELEASE SAVEPOINT asking");
      return true;
    } catch (error: unknown) {
      await other.query("ROLLBACK TO SAVEPOINT asking");
      if (sqlStateOf(error) === "55P03") return false;
      throw error;
    }
  }

  it("leaves a deal whose enquiry a writer holds, counted and not listed, and joins it once the writer is gone", async () => {
    const { enquiryId, deal, proposal, y } = await dealReachingY("a deal whose enquiry a writer holds");
    const writer = await pool.connect(), join = await connection();
    try {
      await writer.query("BEGIN");
      await writer.query("SELECT id FROM enquiries WHERE id = $1 FOR NO KEY UPDATE", [enquiryId]);
      const { result, waited } = await joinWatched(join);
      // The deal's own proposal reaches Y, but its enquiry is held: the deal is left, not listed, and counted.
      expect([await linkOf("opportunities", deal), await reviewsOf(deal), await reviewsOf(enquiryId), waited]).toEqual([null, [], [], false]);
      expect(result).toEqual({ joined: 0, events_made: 0, listed: 0, deals_skipped: 1 });
      await writer.query("COMMIT");
      expect(await runOn(join)).toEqual({ joined: 3, events_made: 0, listed: 0, deals_skipped: 0 });
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
      join.release();
    }
    expect([await linkOf("opportunities", deal), await linkOf("enquiries", enquiryId), await linkOf("proposals", proposal)]).toEqual([y, y, y]);
  }, 60_000);

  it("leaves a deal whose enquiry a writer is linking to another event, and the next run joins the deal there and lists its proposal", async () => {
    const { enquiryId, deal, proposal, x, y } = await dealReachingY("a deal whose enquiry a writer links elsewhere");
    const writer = await pool.connect(), join = await connection();
    try {
      // The writer holds the enquiry and links it to X, as the bind does when a date is held for it.
      await writer.query("BEGIN");
      await writer.query("UPDATE enquiries SET event_id = $2 WHERE id = $1", [enquiryId, x]);
      const { result, waited } = await joinWatched(join);
      expect([await linkOf("opportunities", deal), await linkOf("proposals", proposal), waited]).toEqual([null, null, false]);
      expect(result?.["deals_skipped"]).toBe(1);
      await writer.query("COMMIT");
      // The next run decides the deal from the enquiry's new link: it joins X with its enquiry, and its
      // proposal, whose plan reaches Y, is listed between the two.
      expect(await runOn(join)).toEqual({ joined: 1, events_made: 0, listed: 1, deals_skipped: 0 });
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
      join.release();
    }
    expect([await linkOf("enquiries", enquiryId), await linkOf("opportunities", deal), await linkOf("proposals", proposal),
      await reviewsOf(proposal)]).toEqual([x, x, null, [{ reason: "paths_disagree", candidate_event_ids: [x, y].sort() }]]);
  }, 60_000);

  it("leaves a deal whose enquiry's link a writer is moving, and the next run joins the deal to the enquiry's new event", async () => {
    const v = await venueIn(pool, "a deal whose enquiry a writer moves");
    const x = await eventIn(pool, v.venueId, "X"), moved = await eventIn(pool, v.venueId, "Where it moves");
    const enquiryId = await enquiryIn(pool, v.venueId, "under_review");
    await pool.query("UPDATE enquiries SET event_id = $2 WHERE id = $1", [enquiryId, x]);
    const deal = await dealIn(pool, v.venueId, "qualified", enquiryId);
    const writer = await pool.connect(), join = await connection();
    try {
      // The writer moves the enquiry's link (a person moving its last held date); the join reads X before.
      await writer.query("BEGIN");
      await writer.query("UPDATE enquiries SET event_id = $2 WHERE id = $1", [enquiryId, moved]);
      const { result, waited } = await joinWatched(join);
      expect([await linkOf("opportunities", deal), await reviewsOf(deal), waited]).toEqual([null, [], false]);
      expect(result?.["deals_skipped"]).toBe(1);
      await writer.query("COMMIT");
      expect(await runOn(join)).toEqual({ joined: 1, events_made: 0, listed: 0, deals_skipped: 0 });
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
      join.release();
    }
    expect([await linkOf("enquiries", enquiryId), await linkOf("opportunities", deal)]).toEqual([moved, moved]);
  }, 60_000);

  it("holds the enquiry a deal was decided from until it commits: a writer then asking for the enquiry waits, and reads the deal's event", async () => {
    // Two enquiries the run does not join itself: one that asks to book nothing, whose deal joins Y through
    // its own proposal; and one already in X, whose deal joins it there.
    const reaching = await dealReachingY("a deal decided while its enquiry is held", "venue-access");
    const v = await venueIn(pool, "a deal joining its enquiry's event");
    const x = await eventIn(pool, v.venueId, "X");
    const inX = await enquiryIn(pool, v.venueId, "under_review");
    await pool.query("UPDATE enquiries SET event_id = $2 WHERE id = $1", [inX, x]);
    const inXDeal = await dealIn(pool, v.venueId, "qualified", inX);
    const writer = await connection(), join = await connection();
    try {
      await join.query("BEGIN");
      const { waited } = await joinWatched(join);
      expect(waited).toBe(false);
      // While the run is open, neither enquiry can be taken for update.
      await writer.query("BEGIN");
      expect([await canTake(writer, reaching.enquiryId), await canTake(writer, inX)]).toEqual([false, false]);
      // A writer that asks waits for the run; once it commits, the writer's next statement reads the deal's event.
      const writerPid = (await writer.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
      if (writerPid === undefined) throw new Error("No backend");
      let granted = false;
      const asking = writer.query("SELECT id FROM enquiries WHERE id = $1 FOR NO KEY UPDATE", [reaching.enquiryId])
        .finally(() => { granted = true; });
      asking.catch(() => undefined);
      expect(await waitingOnALock(writerPid, () => granted)).toBe(true);
      await join.query("COMMIT");
      await asking;
      expect([await linkOf("opportunities", reaching.deal), await linkOf("opportunities", inXDeal)]).toEqual([reaching.y, x]);
      expect((await writer.query<Row>("SELECT event_id FROM opportunities WHERE id = $1", [reaching.deal])).rows[0]?.["event_id"])
        .toBe(reaching.y);
      await writer.query("COMMIT");
    } finally {
      await writer.query("ROLLBACK");
      await join.query("ROLLBACK");
      writer.release();
      join.release();
    }
  }, 60_000);

  it("never waits for a merge undo that holds a deal and then asks for its enquiry: it leaves the deal, and the undo goes on once the run commits", async () => {
    // A withdrawn enquiry (the run makes it no event of its own) with an open deal whose proposal reaches Y.
    const { enquiryId, deal, proposal, y } = await dealReachingY("a deal a merge undo holds");
    await pool.query("UPDATE enquiries SET state = 'withdrawn' WHERE id = $1", [enquiryId]);
    const undo = await connection(), join = await connection();
    try {
      // The undo takes the deal, then (below) its enquiry, the order the merge undo moves rows back in.
      await undo.query("BEGIN");
      await undo.query("UPDATE opportunities SET title = title WHERE id = $1", [deal]);
      await join.query("BEGIN");
      const { result, waited } = await joinWatched(join);
      expect([await linkOf("opportunities", deal), waited]).toEqual([null, false]);
      const undoPid = (await undo.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
      if (undoPid === undefined) throw new Error("No backend");
      let done = false;
      const moving = undo.query("UPDATE enquiries SET name = name WHERE id = $1", [enquiryId]).finally(() => { done = true; });
      moving.catch(() => undefined);
      // The undo waits for the run's hold on the enquiry; the run waits for nothing, so it commits, and the
      // undo goes on: no deadlock.
      expect(await waitingOnALock(undoPid, () => done)).toBe(true);
      expect(result?.["deals_skipped"]).toBe(1);
      await join.query("COMMIT");
      await moving;
      await undo.query("COMMIT");
      expect(await runOn(join)).toEqual({ joined: 3, events_made: 0, listed: 0, deals_skipped: 0 });
    } finally {
      await undo.query("ROLLBACK");
      await join.query("ROLLBACK");
      undo.release();
      join.release();
    }
    expect([await linkOf("opportunities", deal), await linkOf("enquiries", enquiryId), await linkOf("proposals", proposal)]).toEqual([y, y, y]);
  }, 60_000);

  it("holds a proposal's enquiry while it joins a proposal under another enquiry's deal: a writer linking the enquiry first makes it leave the proposal, which the next run lists; a writer after it waits", async () => {
    // E holds the other enquiry's dates and so its deal; the proposal names that deal and an enquiry of its own.
    async function underAnothersDeal(label: string, eventType = "wedding") {
      const v = await venueIn(pool, label);
      const e = await eventIn(pool, v.venueId, "E"), x = await eventIn(pool, v.venueId, "X");
      const { deal: othersDeal } = await heldWithDeal(v, e);
      const enquiryId = await enquiryIn(pool, v.venueId, "under_review", eventType);
      await replied(enquiryId);
      const proposal = await proposalIn(pool, v.venueId, "sent", { opportunityId: othersDeal, enquiryId });
      return { e, x, enquiryId, othersDeal, proposal };
    }
    // The writer first: it links the enquiry to X while the run decides the proposal.
    const first = await underAnothersDeal("a proposal whose enquiry a writer links");
    const writer = await connection(), join = await connection();
    try {
      await writer.query("BEGIN");
      await writer.query("UPDATE enquiries SET event_id = $2 WHERE id = $1", [first.enquiryId, first.x]);
      const { waited } = await joinWatched(join);
      expect([await linkOf("opportunities", first.othersDeal), await linkOf("proposals", first.proposal), await reviewsOf(first.proposal), waited])
        .toEqual([first.e, null, [], false]);
      await writer.query("COMMIT");
      // The next run reads the enquiry in X and the deal in E: the proposal is listed between them.
      await runOn(join);
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
      join.release();
    }
    expect([await linkOf("enquiries", first.enquiryId), await linkOf("proposals", first.proposal), await reviewsOf(first.proposal)])
      .toEqual([first.x, null, [{ reason: "paths_disagree", candidate_event_ids: [first.e, first.x].sort() }]]);

    // The run first, its enquiry one the run does not join itself (it asks to book nothing): the enquiry is
    // held until the run commits, and a writer asking for it then reads the proposal's event.
    const later = await underAnothersDeal("a proposal decided while its enquiry is held", "venue-access");
    const asker = await connection(), run = await connection();
    try {
      await run.query("BEGIN");
      const { waited } = await joinWatched(run);
      expect(waited).toBe(false);
      await asker.query("BEGIN");
      expect(await canTake(asker, later.enquiryId)).toBe(false);
      await run.query("COMMIT");
      expect(await canTake(asker, later.enquiryId)).toBe(true);
      expect((await asker.query<Row>("SELECT event_id FROM proposals WHERE id = $1", [later.proposal])).rows[0]?.["event_id"]).toBe(later.e);
      await asker.query("COMMIT");
    } finally {
      await asker.query("ROLLBACK");
      await run.query("ROLLBACK");
      asker.release();
      run.release();
    }
  }, 60_000);
});

describe.skipIf(target === undefined)("the spine: the undo beside a live writer", () => {
  let spine: SpineDatabase | undefined;
  let pool: Pool;

  beforeAll(async () => {
    spine = await openSpineDatabase("links_undo_beside_writer");
    pool = spine.pool;
  }, 180_000);
  afterAll(async () => { await spine?.close(); });

  const one = async (client: Pool | PoolClient, text: string, values: readonly unknown[] = []): Promise<Row | undefined> =>
    (await client.query<Row>(text, [...values])).rows[0];
  const undoIsOn = async (client: PoolClient): Promise<unknown> =>
    (await one(client, "SELECT current_setting('venviewer.undo_event_links', true) IS NOT DISTINCT FROM 'on' AS on"))?.["on"];

  it("leaves a record and an event a writer holds to its next run, never waits for them, and leaves the link rule in force even when it fails", async () => {
    const v = await venueIn(pool, "undo beside a writer");
    const x = await eventIn(pool, v.venueId, "X");
    // One enquiry joins X through its held date; one worked enquiry is given an event of its own.
    const held = await enquiryIn(pool, v.venueId, "under_review");
    await pool.query(`INSERT INTO bookings (venue_id, space_id, event_id, enquiry_id, kind, status, title, starts_at, ends_at)
      VALUES ($1, $2, $3, $4, 'hold', 'active', 'Held date', now() + interval '400 days', now() + interval '400 days 4 hours')`,
    [v.venueId, v.rooms.hall, x, held]);
    const worked = await enquiryIn(pool, v.venueId, "under_review");
    await pool.query(`UPDATE enquiries SET first_response_at = created_at, first_response_channel = 'email',
      first_response_recorded_at = created_at WHERE id = $1`, [worked]);
    expect(await one(pool, "SELECT * FROM spine_join_old_records()")).toEqual({ joined: 2, events_made: 1, listed: 0, deals_skipped: 0 });
    const made = (await one(pool, "SELECT event_id FROM enquiries WHERE id = $1", [worked]))?.["event_id"];
    const links = async (): Promise<unknown[]> => [
      (await one(pool, "SELECT event_id FROM enquiries WHERE id = $1", [held]))?.["event_id"],
      (await one(pool, "SELECT event_id FROM enquiries WHERE id = $1", [worked]))?.["event_id"],
    ];

    const writer = await pool.connect(), undo = await pool.connect();
    try {
      // A lock wait would fail after three seconds rather than hang.
      await undo.query("SET lock_timeout = '3s'");
      // An undo that fails part-way (here a read-only transaction refuses its first row lock) leaves the rule in force.
      await undo.query("BEGIN READ ONLY");
      await undo.query("SAVEPOINT failing");
      await expect(undo.query("SELECT * FROM spine_undo_joins()")).rejects.toThrow(/read-only transaction/);
      await undo.query("ROLLBACK TO SAVEPOINT failing");
      expect(await undoIsOn(undo)).toBe(false);
      await undo.query("ROLLBACK");

      // The writer holds the first enquiry's row, and holds the made event as a key share, as anything
      // attaching a row to it does until it commits.
      await writer.query("BEGIN");
      await writer.query("SELECT id FROM enquiries WHERE id = $1 FOR NO KEY UPDATE", [held]);
      await writer.query("SELECT id FROM events WHERE id = $1 FOR KEY SHARE", [made]);
      const started = Date.now();
      expect(await one(undo, "SELECT * FROM spine_undo_joins()")).toEqual({ emptied: 0, events_removed: 0, left_alone: 2 });
      expect(Date.now() - started).toBeLessThan(2_500);
      expect(await links()).toEqual([x, made]);
      expect(await one(pool, "SELECT count(*)::int AS count FROM event_link_joins WHERE undone_at IS NULL")).toEqual({ count: 2 });
      await writer.query("COMMIT");

      // Its next run finishes the job.
      expect(await one(undo, "SELECT * FROM spine_undo_joins()")).toEqual({ emptied: 2, events_removed: 1, left_alone: 0 });
    } finally {
      await writer.query("ROLLBACK");
      writer.release();
      undo.release();
    }
    expect(await links()).toEqual([null, null]);
    expect(await one(pool, `SELECT (SELECT count(*)::int FROM events WHERE id = $1) AS events,
      (SELECT count(*)::int FROM event_phases WHERE event_id = $1) AS phases,
      (SELECT count(*)::int FROM event_link_joins WHERE undone_at IS NULL) AS joins`, [made])).toEqual({ events: 0, phases: 0, joins: 0 });
    expect(await one(pool, "SELECT count(*)::int AS count FROM events WHERE id = $1", [x])).toEqual({ count: 1 });
  }, 60_000);

  // An event the join made that a person has since worked on stays, and so does its record's link:
  // renamed (both of the event's edit paths move its updated_at), one of its phases edited (which
  // moves the phase's updated_at), or a phase given a time. Untouched, it goes (the case above).
  it.each([
    ["renamed", "UPDATE events SET name = 'Renamed by a person', updated_at = updated_at + interval '1 minute' WHERE id = $1"],
    ["given a note on a phase",
      "UPDATE event_phases SET notes = 'Edited by a person', updated_at = updated_at + interval '1 minute' WHERE event_id = $1 AND sort_order = 0"],
    ["given a time on a phase", "UPDATE event_phases SET starts_at = now() + interval '400 days' WHERE event_id = $1 AND sort_order = 0"],
  ] as const)("keeps a made event a person has %s, and its enquiry's link", async (label, edit) => {
    const v = await venueIn(pool, `undo keeps an event ${label}`);
    const worked = await enquiryIn(pool, v.venueId, "under_review");
    await pool.query(`UPDATE enquiries SET first_response_at = created_at, first_response_channel = 'email',
      first_response_recorded_at = created_at WHERE id = $1`, [worked]);
    await one(pool, "SELECT * FROM spine_join_old_records()");
    const made = (await one(pool, "SELECT event_id FROM enquiries WHERE id = $1", [worked]))?.["event_id"];
    if (typeof made !== "string") throw new Error("The join made no event for the worked enquiry");
    expect((await pool.query(edit, [made])).rowCount).toBe(1);

    await one(pool, "SELECT * FROM spine_undo_joins()");
    expect(await one(pool, "SELECT count(*)::int AS count FROM events WHERE id = $1", [made])).toEqual({ count: 1 });
    expect(await one(pool, "SELECT event_id FROM enquiries WHERE id = $1", [worked])).toEqual({ event_id: made });
  }, 60_000);
});

describe.skipIf(target === undefined)("the spine: the migration beside a table someone else holds", () => {
  it("takes its tables before anything else, gives up within its own lock limit, rolls back whole, and runs once the table is free", async () => {
    const before = await openSpineDatabaseBefore("links_migration_lock");
    const pool = before.pool;
    const holder = await pool.connect();
    let migrating: Promise<unknown> | undefined;
    const one = async (text: string, values: readonly unknown[] = []): Promise<Row | undefined> =>
      (await pool.query<Row>(text, [...values])).rows[0];
    const spineParts = async (): Promise<Row | undefined> => one(`SELECT
      EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'enquiries' AND column_name = 'event_id') AS link,
      to_regclass('public.event_link_joins') IS NOT NULL AS joins,
      (SELECT count(*)::int FROM drizzle.__drizzle_migrations) AS ledger`);
    try {
      const unmigrated = await spineParts();
      expect(unmigrated).toMatchObject({ link: false, joins: false });
      // Any lock on a table conflicts with ACCESS EXCLUSIVE; this one is held until the case lets it go.
      await holder.query("BEGIN");
      await holder.query("LOCK TABLE proposals IN ACCESS SHARE MODE");

      let finished = false;
      const isFinished = (): boolean => finished;
      const started = Date.now();
      const running = before.migrateToHead().finally(() => { finished = true; });
      migrating = running;
      // The failure is read where it is awaited below, not reported twice.
      running.catch(() => undefined);

      // The migrator is seen waiting for proposals: the wait lasts the file's five seconds, far longer than a poll.
      let waiting: Row | undefined;
      while (waiting === undefined && !isFinished()) {
        waiting = await one(`SELECT l.pid, a.query FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
          WHERE l.relation = 'proposals'::regclass AND NOT l.granted`);
        if (waiting === undefined) await new Promise((done) => setTimeout(done, 10));
      }
      if (waiting === undefined) throw new Error("The migrator was never seen waiting for proposals");
      // It waits in its first lock, holding none of the other tables it takes.
      expect(String(waiting["query"])).toContain('LOCK TABLE "proposals", "enquiries", "opportunities", "events", "client_accounts"');
      expect((await pool.query<Row>(`SELECT c.relname FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
        WHERE l.pid = $1 AND l.granted AND c.relname IN ('enquiries', 'opportunities', 'events', 'client_accounts')`,
      [waiting["pid"]])).rows).toEqual([]);

      const failure = await running.then(() => null, (error: unknown) => error);
      const took = Date.now() - started;
      // Lock not available, after the file's own five seconds: not the connection's twenty.
      expect(sqlStateOf(failure)).toBe("55P03");
      expect(took).toBeGreaterThanOrEqual(4_500);
      expect(took).toBeLessThan(15_000);
      // Nothing of the spine is left: no link, no record of joins, no ledger row.
      expect(await spineParts()).toEqual(unmigrated);

      await holder.query("ROLLBACK");
      await before.migrateToHead();
      const migrated = await spineParts();
      expect(migrated).toMatchObject({ link: true, joins: true });
      expect(Number(migrated?.["ledger"])).toBeGreaterThan(Number(unmigrated?.["ledger"]));
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
      await migrating?.catch(() => undefined);
      await before.close();
    }
  }, 180_000);

  it("takes venues and users first: a venue row a writer has updated makes it give up within its own lock limit, holding none of the five, and it runs once the writer ends", async () => {
    const before = await openSpineDatabaseBefore("links_migration_venue_lock");
    const pool = before.pool;
    const holder = await pool.connect();
    let migrating: Promise<unknown> | undefined;
    const one = async (text: string, values: readonly unknown[] = []): Promise<Row | undefined> =>
      (await pool.query<Row>(text, [...values])).rows[0];
    const spineParts = async (): Promise<Row | undefined> => one(`SELECT
      EXISTS (SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'enquiries' AND column_name = 'event_id') AS link,
      to_regclass('public.event_link_joins') IS NOT NULL AS joins,
      (SELECT count(*)::int FROM drizzle.__drizzle_migrations) AS ledger`);
    try {
      const unmigrated = await spineParts();
      expect(unmigrated).toMatchObject({ link: false, joins: false });
      const venueId = (await one(`INSERT INTO venues (name, slug, address)
        VALUES ('TEST ONLY venue writer', 'spine-venue-writer', 'Disposable fixture') RETURNING id`))?.["id"];
      if (typeof venueId !== "string") throw new Error("The fixture wrote no venue");
      // A writer that updates its venue's row first (an inventory decision
      // does) holds ROW EXCLUSIVE on venues until it commits; it may then read
      // events.
      await holder.query("BEGIN");
      await holder.query("UPDATE venues SET updated_at = updated_at WHERE id = $1", [venueId]);

      let finished = false;
      const isFinished = (): boolean => finished;
      const started = Date.now();
      const running = before.migrateToHead().finally(() => { finished = true; });
      migrating = running;
      // The failure is read where it is awaited below, not reported twice.
      running.catch(() => undefined);

      // The migrator is seen waiting for venues: the wait lasts the file's five seconds, far longer than a poll.
      let waiting: Row | undefined;
      while (waiting === undefined && !isFinished()) {
        waiting = await one(`SELECT l.pid, l.mode, a.query FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
          WHERE l.relation = 'venues'::regclass AND NOT l.granted`);
        if (waiting === undefined) await new Promise((done) => setTimeout(done, 10));
      }
      if (waiting === undefined) throw new Error("The migrator was never seen waiting for venues");
      // It waits in its first lock: the statement of section 0 (its long
      // comment fills the start of the text pg_stat_activity keeps), in SHARE
      // ROW EXCLUSIVE, holding none of the five it takes next.
      expect(String(waiting["query"])).toContain("-- 0. The tables, in the writers' order");
      expect(waiting["mode"]).toBe("ShareRowExclusiveLock");
      expect((await pool.query<Row>(`SELECT c.relname FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
        WHERE l.pid = $1 AND l.granted AND c.relname IN ('proposals', 'enquiries', 'opportunities', 'events', 'client_accounts')`,
      [waiting["pid"]])).rows).toEqual([]);

      const failure = await running.then(() => null, (error: unknown) => error);
      const took = Date.now() - started;
      // Lock not available, after the file's own five seconds: not the connection's twenty.
      expect(sqlStateOf(failure)).toBe("55P03");
      expect(took).toBeGreaterThanOrEqual(4_500);
      expect(took).toBeLessThan(15_000);
      expect(await spineParts()).toEqual(unmigrated);

      await holder.query("ROLLBACK");
      await before.migrateToHead();
      const migrated = await spineParts();
      expect(migrated).toMatchObject({ link: true, joins: true });
      expect(Number(migrated?.["ledger"])).toBeGreaterThan(Number(unmigrated?.["ledger"]));
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
      await migrating?.catch(() => undefined);
      await before.close();
    }
  }, 180_000);
});

/** The spine's migration, split as the migrator splits it; found by the end of its tag, never by its number. */
async function spineChunks(): Promise<string[]> {
  const folder = resolve(import.meta.dirname, "../../drizzle");
  const [file, ...others] = (await readdir(folder)).filter((name) => name.endsWith("_event_spine_links.sql"));
  if (file === undefined || others.length > 0) throw new Error("Exactly one *_event_spine_links migration is expected");
  return (await readFile(join(folder, file), "utf8")).split("--> statement-breakpoint");
}

// Rows of every kind the join reads, on a database written before the spine,
// so that each of its steps runs and takes its own locks: held dates in
// events, worked and unworked enquiries, deals with sent proposals whose floor
// plans reach events, deposit requests with no event, agreements, quotes,
// viewings, and October's questions for the copy.
const ROWS_FOR_THE_JOIN = `
  INSERT INTO venues (id, name, slug, address)
    VALUES ('00000000-0000-4000-8000-0000000000f1', 'TEST ONLY lock footprint', 'spine-lock-footprint', 'Disposable fixture');
  INSERT INTO spaces (id, venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline, sort_order)
    VALUES ('00000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000f1', 'Hall', 'spine-lock-footprint-hall',
      20, 10, 6, '[]'::jsonb, 0);
  INSERT INTO events (venue_id, name, status, deleted_at)
    SELECT '00000000-0000-4000-8000-0000000000f1', 'TEST ONLY event ' || g, 'draft', CASE WHEN g % 20 = 0 THEN now() END
    FROM generate_series(1, 25) g;
  INSERT INTO configurations (space_id, venue_id, name, layout_style)
    SELECT '00000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000f1', 'TEST ONLY plan ' || g, 'dinner-rounds'
    FROM generate_series(1, 20) g;
  INSERT INTO event_configuration_links (event_id, configuration_id, link_type)
    SELECT e.id, c.id, 'source_configuration'
    FROM (SELECT id, row_number() OVER (ORDER BY id) r FROM configurations) c
    JOIN (SELECT id, row_number() OVER (ORDER BY id) r FROM events WHERE deleted_at IS NULL) e ON e.r = c.r;
  INSERT INTO enquiries (venue_id, space_id, state, name, email, event_type, created_at,
      first_response_at, first_response_channel, first_response_recorded_at)
    SELECT '00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000f2',
      CASE g % 5 WHEN 2 THEN 'submitted' WHEN 4 THEN 'withdrawn' ELSE 'under_review' END,
      'TEST ONLY enquiry ' || g, 'footprint' || g || '@spine.invalid', 'wedding', now() - make_interval(mins => 100 - g),
      CASE WHEN g % 5 = 1 THEN now() END, CASE WHEN g % 5 = 1 THEN 'email' END, CASE WHEN g % 5 = 1 THEN now() END
    FROM generate_series(1, 100) g;
  WITH q AS (SELECT id, row_number() OVER (ORDER BY created_at) r FROM enquiries),
       e AS (SELECT id, row_number() OVER (ORDER BY id) r FROM events WHERE deleted_at IS NULL)
  INSERT INTO bookings (venue_id, space_id, event_id, enquiry_id, kind, status, title, starts_at, ends_at)
    SELECT '00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000f2', e.id, q.id, 'hold', 'active', 'Held',
      timestamptz '2031-01-01' + make_interval(days => q.r::int), timestamptz '2031-01-01' + make_interval(days => q.r::int, hours => 4)
    FROM q JOIN e ON e.r = 1 + (q.r % (SELECT count(*) FROM e)) WHERE q.r % 5 = 0;
  INSERT INTO opportunities (venue_id, title, stage, source_enquiry_id)
    SELECT venue_id, 'TEST ONLY deal', 'qualified', id
    FROM (SELECT *, row_number() OVER (ORDER BY created_at) r FROM enquiries) q WHERE q.r % 5 = 3;
  WITH o AS (SELECT o.id, o.source_enquiry_id, row_number() OVER (ORDER BY o.id) r FROM opportunities o),
       c AS (SELECT id, row_number() OVER (ORDER BY id) r FROM configurations)
  INSERT INTO proposals (venue_id, title, status, sent_at, opportunity_id, enquiry_id, configuration_id)
    SELECT '00000000-0000-4000-8000-0000000000f1', 'TEST ONLY proposal', 'sent', now(), o.id, o.source_enquiry_id, c.id
    FROM o LEFT JOIN c ON c.r = o.r;
  INSERT INTO proposals (venue_id, title, status, sent_at, enquiry_id)
    SELECT venue_id, 'TEST ONLY proposal', 'sent', now(), id
    FROM (SELECT *, row_number() OVER (ORDER BY created_at) r FROM enquiries) q WHERE q.r % 5 = 4;
  INSERT INTO proposal_deposit_requests (venue_id, proposal_id, event_id, proposal_version, proposal_version_hash, basis,
      quote_total_minor, amount_minor, currency)
    SELECT venue_id, id, NULL, 1, repeat('a', 64), 'amount', 100000, 25000, 'GBP'
    FROM (SELECT *, row_number() OVER (ORDER BY id) r FROM proposals WHERE opportunity_id IS NOT NULL) p WHERE p.r % 4 = 0;
  INSERT INTO proposals (venue_id, title, status)
    SELECT '00000000-0000-4000-8000-0000000000f1', 'TEST ONLY archived', 'archived' FROM generate_series(1, 5);
  INSERT INTO proposal_contract_versions (venue_id, proposal_id, version, proposal_version, proposal_version_hash, document, document_hash)
    SELECT venue_id, id, 1, 1, repeat('a', 64), '{}'::jsonb, repeat('b', 64) FROM proposals WHERE status = 'archived';
  INSERT INTO quotes (venue_id, enquiry_id, name)
    SELECT venue_id, id, 'TEST ONLY quote' FROM (SELECT *, row_number() OVER (ORDER BY created_at) r FROM enquiries) q WHERE q.r % 10 = 2;
  WITH q AS (SELECT id, row_number() OVER (ORDER BY created_at) r FROM enquiries)
  INSERT INTO bookings (venue_id, space_id, enquiry_id, kind, status, title, starts_at, ends_at)
    SELECT '00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000f2', q.id, 'viewing', 'active', 'Viewing',
      timestamptz '2035-01-01' + make_interval(days => q.r::int), timestamptz '2035-01-01' + make_interval(days => q.r::int, hours => 1)
    FROM q WHERE q.r % 10 = 7;
  INSERT INTO event_binding_reviews (venue_id, event_id, reason, detail, previous_status)
    SELECT venue_id, id, 'possibly_same_event', 'TEST ONLY.', NULL FROM events LIMIT 5;
`;

describe.skipIf(target === undefined)("the spine: the migration's locks on the tables it found", () => {
  // Every lock mode stronger than ROW EXCLUSIVE, weakest first, as pg_locks names them.
  const STRONGER_THAN_ROW_EXCLUSIVE = ["ShareUpdateExclusiveLock", "ShareLock", "ShareRowExclusiveLock", "ExclusiveLock", "AccessExclusiveLock"];
  // What its two LOCK statements take.
  const DECLARED: Readonly<Record<string, string>> = {
    client_accounts: "AccessExclusiveLock", enquiries: "AccessExclusiveLock", events: "AccessExclusiveLock",
    opportunities: "AccessExclusiveLock", proposals: "AccessExclusiveLock",
    users: "ShareRowExclusiveLock", venues: "ShareRowExclusiveLock",
  };
  // What the join does over those rows: it joins and makes events (and gives deposit requests theirs).
  const JOINED_OVER_THE_ROWS = 170;
  const MADE_OVER_THE_ROWS = 65;

  it("takes every lock stronger than ROW EXCLUSIVE on a table it found in its two LOCK statements, and no later statement takes a new one", async () => {
    const before = await openSpineDatabaseBefore("links_migration_footprint");
    const client = await before.pool.connect();
    let open = false;
    try {
      await client.query(ROWS_FOR_THE_JOIN);
      const found = new Map((await client.query<{ oid: string; name: string }>(`SELECT c.oid::text AS oid, c.relname AS name
        FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')`))
        .rows.map((row): [string, string] => [row.oid, row.name]));
      // The strongest mode this connection holds on each table it found, when stronger than ROW EXCLUSIVE.
      const strongest = async (): Promise<Record<string, string>> => {
        const held: Record<string, string> = {};
        for (const row of (await client.query<{ oid: string; mode: string }>(`SELECT l.relation::text AS oid, l.mode
          FROM pg_locks l WHERE l.pid = pg_backend_pid() AND l.locktype = 'relation' AND l.granted`)).rows) {
          const name = found.get(row.oid);
          const rank = STRONGER_THAN_ROW_EXCLUSIVE.indexOf(row.mode);
          if (name === undefined || rank < 0) continue;
          const now = held[name];
          if (now === undefined || STRONGER_THAN_ROW_EXCLUSIVE.indexOf(now) < rank) held[name] = row.mode;
        }
        return held;
      };
      const chunks = await spineChunks();
      await client.query("BEGIN");
      open = true;
      // The file's own lock limit bounds it; the pool's statement limit is lifted for the join over these rows.
      await client.query("SET LOCAL statement_timeout = 0");
      let afterTheLocks: Record<string, string> | null = null;
      const joinRuns: Row[] = [];
      for (const chunk of chunks) {
        const result = await client.query<Row>(chunk);
        if (chunk.includes('LOCK TABLE "proposals", "enquiries", "opportunities", "events", "client_accounts"')) {
          afterTheLocks = await strongest();
        }
        if (chunk.includes("SELECT * FROM spine_join_old_records(")) joinRuns.push(...result.rows);
      }
      const atTheEnd = await strongest();
      await client.query("ROLLBACK");
      open = false;
      // Read after the two LOCK statements and again before COMMIT: the same
      // seven, in the modes the two statements take (an empty read fails).
      expect(afterTheLocks).toEqual(DECLARED);
      expect(atTheEnd).toEqual(DECLARED);
      // The join ran over the rows, so its own locks are among those read.
      expect(joinRuns).toEqual([{ joined: JOINED_OVER_THE_ROWS, events_made: MADE_OVER_THE_ROWS, listed: 0, deals_skipped: 0 }]);
    } finally {
      if (open) await client.query("ROLLBACK");
      client.release();
      await before.close();
    }
  }, 180_000);
});
