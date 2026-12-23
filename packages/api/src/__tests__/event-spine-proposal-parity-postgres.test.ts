import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { ensureProposalEvent } from "../services/proposal-event.js";
import { openSpineDatabase, platformTarget, venue as venueIn, type SpineDatabase, type SpineVenue } from "./helpers/event-spine-fixtures.js";

// ---------------------------------------------------------------------------
// The rule of event-spine-reach-parity-postgres.test.ts, for the third live
// writer: ensureProposalEvent gives a proposal its event as it is made or
// sent, and the nightly join of old records (spine_join_old_records) decides
// the same proposal from the same rows. The writer may abstain where the join
// acts, but never makes, joins or picks anything the join would not. So the
// join is the outside reference, and each case runs, on the same rows (a
// savepoint puts them back between):
//   - the join alone;
//   - the writer alone: the proposal is where the join alone puts it, with its
//     enquiry and its deposit request; or it has no event;
//   - the join after the writer, which must arrive where the join alone does,
//     whatever the writer did.
// A proposal the join alone gives an event and the writer leaves with none is
// one of two kinds: it waits for a deal that has no event yet, which the join
// settles in the same run and the writer cannot (waitsForADeal); or it is
// over, and the join makes the event for its enquiry's sake
// (overBesideAnOpenEnquiry).
//
// The cases are generated from what the join's proposal loop tells apart: the
// proposal's status, with an agreement or not; its enquiry; its deal; its
// deposit request in force; the events its floor plan is linked to; and what
// else of its enquiry's reaches an event. E1 and E2 are live events of the
// venue; "the deleted event" is one of its events that was deleted. The gate
// runs every case that differs from a plain draft for an open enquiry in at
// most two of those at once, and a refused one whose plan is in another event
// than its deal, its enquiry or what else there is of its enquiry's; with
// SPINE_PARITY=full it runs every combination, which a change to the rule asks
// for.
//
// Not generated, and why: a proposal, enquiry or deal already on the join's
// list (the writer decides on today's data where the join skips it); an open
// deal beside another open deal on one event (the database refuses it); a
// deleted proposal (nothing gives one an event).
// ---------------------------------------------------------------------------

const target = platformTarget();
const FULL = process.env["SPINE_PARITY"] === "full";

const STATUSES = ["draft", "sent", "declined", "declined with an agreement"] as const;
const ENQUIRIES = ["open", "none", "closed", "draft", "request", "linked to E1", "linked to the deleted event"] as const;
const DEALS = [
  "none",
  "its enquiry's, open, with no event", "its enquiry's, open, in E1", "its enquiry's, open, in E2", "its enquiry's, open, in the deleted event",
  "its enquiry's, lost, with no event", "its enquiry's, lost, in E1",
  "its enquiry's, deleted, in E1", "its enquiry's, deleted, with no event",
  "no enquiry's, open, with no event", "no enquiry's, open, in E2", "no enquiry's, lost, with no event", "no enquiry's, lost, in E2",
  "another enquiry's, lost, with no event",
] as const;
const REQUESTS = ["none", "naming none", "naming E1", "naming E2", "naming the deleted event"] as const;
const PLANS = ["none", "E1", "E2", "both"] as const;
/** What else of its enquiry's there is. */
const BESIDES = ["nothing", "a booking in E1", "a booking in E2", "an open deal with no event", "another proposal asking a deposit for E2"] as const;

interface Case {
  readonly status: (typeof STATUSES)[number];
  readonly enquiry: (typeof ENQUIRIES)[number];
  readonly deal: (typeof DEALS)[number];
  readonly request: (typeof REQUESTS)[number];
  readonly plan: (typeof PLANS)[number];
  readonly besides: (typeof BESIDES)[number];
}

function nameOf(k: Case): string {
  return `${k.status} | enquiry ${k.enquiry} | deal ${k.deal} | request ${k.request} | plan ${k.plan} | besides ${k.besides}`;
}

/** Rows that can be: no enquiry has no deal of its own and nothing besides. */
function possible(k: Case): boolean {
  return k.enquiry !== "none" || (!k.deal.startsWith("its enquiry's") && k.besides === "nothing");
}

/** Whether the gate runs a case, by how it differs from a plain draft for an open enquiry (above). */
function inTheGate(k: Case): boolean {
  const around = [k.deal !== "none", k.enquiry !== "open", k.besides !== "nothing"].filter(Boolean).length;
  return [k.status !== "draft", k.request !== "none", k.plan !== "none"].filter(Boolean).length + around <= 2
    || (k.status === "declined" && k.plan === "E2" && k.request === "none" && around === 1);
}

/** The cases of one enquiry and one deal. */
function casesOf(enquiry: Case["enquiry"], deal: Case["deal"]): readonly Case[] {
  return STATUSES.flatMap((status) => REQUESTS.flatMap((request) => PLANS.flatMap((plan) => BESIDES.map((besides) => (
    { status, enquiry, deal, request, plan, besides })))))
    .filter((k) => possible(k) && (FULL || inTheGate(k)));
}

/**
 * The proposals a writer leaves to the join because a deal comes first: its
 * own deal is open with no event, or is not its enquiry's and has none; or its
 * enquiry, which has no link and may become an event, has an open deal with
 * no event of its own.
 */
function waitsForADeal(k: Case): boolean {
  const mayBecome = k.enquiry === "open" || k.enquiry === "closed";
  return k.deal === "its enquiry's, open, with no event" || k.deal === "no enquiry's, open, with no event"
    || (k.deal === "no enquiry's, lost, with no event" || k.deal === "another enquiry's, lost, with no event") && k.enquiry !== "none"
    || mayBecome && k.besides === "an open deal with no event";
}

/**
 * A proposal that is over, for an open enquiry nothing reaches: it need not
 * have an event, so the writer makes none, while the join makes one for the
 * enquiry, which has been worked, and the proposal follows it as history.
 */
function overBesideAnOpenEnquiry(k: Case): boolean {
  return k.status === "declined" && k.enquiry === "open" && k.besides === "nothing" && k.request === "none"
    && (k.plan === "none" || k.plan === "both");
}

/** Where a case's records stand: an event by name, "listed" for a person, or "no event". */
interface Standing {
  readonly proposal: string;
  readonly enquiry: string;
  readonly request: string;
  readonly deal: string;
}

const shown = (s: Standing): string => `proposal: ${s.proposal}; enquiry: ${s.enquiry}; request: ${s.request}; deal: ${s.deal}`;

interface Seeded { readonly proposalId: string; readonly enquiryId: string | null; readonly requestId: string | null; readonly dealId: string | null }

interface Fixed {
  readonly venue: SpineVenue;
  readonly events: Readonly<Record<"E1" | "E2" | "deleted", string>>;
  readonly plans: Readonly<Record<"E1" | "E2" | "both", string>>;
}

async function one(c: PoolClient, text: string, values: readonly unknown[]): Promise<string> {
  const [row] = (await c.query<{ id: string }>(text, [...values])).rows;
  if (row === undefined) throw new Error("The fixture wrote no row");
  return row.id;
}

describe.skipIf(target === undefined)("a proposal's writer decides its event as the join of old records does", () => {
  let spine: SpineDatabase;
  let pool: Pool;
  let fixed: Fixed;
  let ran = 0;
  let gaveAnEvent = 0;
  let waited = 0;

  beforeAll(async () => {
    spine = await openSpineDatabase("proposal_parity");
    pool = spine.pool;
    const v = await venueIn(pool, "proposal parity");
    const c = await pool.connect();
    try {
      const event = (name: string, deleted: boolean): Promise<string> => one(c,
        "INSERT INTO events (venue_id, name, status, deleted_at) VALUES ($1, $2, 'draft', CASE WHEN $3 THEN now() END) RETURNING id",
        [v.venueId, name, deleted]);
      const events = { E1: await event("E1", false), E2: await event("E2", false), deleted: await event("Deleted", true) };
      const plan = async (eventIds: readonly string[]): Promise<string> => {
        const planId = await one(c, `INSERT INTO configurations (space_id, venue_id, name, layout_style)
          VALUES ($1, $2, 'Fixture plan', 'dinner-rounds') RETURNING id`, [v.rooms.hall, v.venueId]);
        for (const eventId of eventIds) {
          await c.query("INSERT INTO event_configuration_links (event_id, configuration_id, link_type) VALUES ($1, $2, 'source_configuration')",
            [eventId, planId]);
        }
        return planId;
      };
      fixed = { venue: v, events, plans: { E1: await plan([events.E1]), E2: await plan([events.E2]), both: await plan([events.E1, events.E2]) } };
    } finally {
      c.release();
    }
  }, 180_000);
  // Ending the pool and the forced drop of the migrated throwaway database can pass the 10 s default hook budget.
  afterAll(async () => { await spine?.close(); }, 120_000);

  /** The event a dimension's words name ("... in E1", "naming none"), or null. */
  function eventNamed(words: string): string | null {
    if (words.endsWith("E1")) return fixed.events.E1;
    if (words.endsWith("E2")) return fixed.events.E2;
    return words.endsWith("the deleted event") ? fixed.events.deleted : null;
  }

  async function seed(c: PoolClient, k: Case): Promise<Seeded> {
    const { venueId, rooms, admin } = fixed.venue;
    // Every row of a case is written in one transaction, so its rows share one now(): what stood before the proposal
    // is made an hour earlier, as the join takes the oldest first.
    const enquiry = async (kind: Exclude<Case["enquiry"], "none">): Promise<string> => {
      const id = randomUUID();
      const state = kind === "closed" ? "withdrawn" : kind === "draft" ? "draft" : "submitted";
      return one(c, `INSERT INTO enquiries (id, venue_id, space_id, state, name, email, event_type, event_id, created_at)
        VALUES ($1, $2, $3, $4, 'Fixture enquirer', $5, $6, $7, now() - interval '2 hours') RETURNING id`,
      [id, venueId, rooms.hall, state, `${id}@event-spine.invalid`, kind === "request" ? "venue-access" : "wedding",
        kind.startsWith("linked") ? eventNamed(kind) : null]);
    };
    const deal = (stage: "qualified" | "lost", enquiryId: string | null, eventId: string | null, deleted = false): Promise<string> => one(c,
      `INSERT INTO opportunities (venue_id, title, stage, source_enquiry_id, event_id, closed_at, deleted_at, created_at)
        VALUES ($1, 'Fixture deal', $2, $3, $4, CASE WHEN $5 THEN now() END, CASE WHEN $6 THEN now() END, now() - interval '1 hour') RETURNING id`,
      [venueId, stage, enquiryId, eventId, stage === "lost", deleted]);
    const proposal = (status: "draft" | "sent" | "declined", links: {
      readonly enquiryId: string | null; readonly dealId?: string | null; readonly planId?: string | null; readonly earlier?: boolean;
    }): Promise<string> => one(c,
      `INSERT INTO proposals (venue_id, title, status, sent_at, opportunity_id, enquiry_id, configuration_id, created_at)
        VALUES ($1, 'Fixture proposal', $2, CASE WHEN $3 THEN now() END, $4, $5, $6, CASE WHEN $7 THEN now() - interval '1 hour' ELSE now() END)
        RETURNING id`,
      [venueId, status, status !== "draft", links.dealId ?? null, links.enquiryId, links.planId ?? null, links.earlier ?? false]);
    const depositRequest = (proposalId: string, eventId: string | null): Promise<string> => one(c,
      `INSERT INTO proposal_deposit_requests (venue_id, proposal_id, event_id, proposal_version, proposal_version_hash, basis,
          quote_total_minor, amount_minor, currency)
        VALUES ($1, $2, $3, 1, $4, 'amount', 100000, 25000, 'GBP') RETURNING id`, [venueId, proposalId, eventId, "a".repeat(64)]);

    const enquiryId = k.enquiry === "none" ? null : await enquiry(k.enquiry);
    let dealId: string | null = null;
    if (k.deal !== "none") {
      const from = k.deal.startsWith("its enquiry's") ? enquiryId : k.deal.startsWith("another enquiry's") ? await enquiry("closed") : null;
      dealId = await deal(k.deal.includes(", open, ") ? "qualified" : "lost", from, eventNamed(k.deal), k.deal.includes(", deleted, "));
    }
    if (k.besides === "a booking in E1" || k.besides === "a booking in E2") {
      await c.query(`INSERT INTO bookings (venue_id, space_id, kind, title, starts_at, ends_at, event_id, enquiry_id, created_by)
        VALUES ($1, $2, 'prospect', 'Interest only', '2031-08-09T12:00:00Z', '2031-08-09T14:00:00Z', $3, $4, $5)`,
      [venueId, rooms.saloon, eventNamed(k.besides), enquiryId, admin.id]);
    } else if (k.besides === "an open deal with no event") {
      await deal("qualified", enquiryId, null);
    } else if (k.besides === "another proposal asking a deposit for E2") {
      await depositRequest(await proposal("sent", { enquiryId, earlier: true }), fixed.events.E2);
    }
    const proposalId = await proposal(k.status === "declined with an agreement" ? "declined" : k.status,
      { enquiryId, dealId, planId: k.plan === "none" ? null : fixed.plans[k.plan] });
    if (k.status === "declined with an agreement") {
      await one(c, `INSERT INTO proposal_contract_versions (venue_id, proposal_id, version, proposal_version, proposal_version_hash, document, document_hash)
        VALUES ($1, $2, 1, 1, $3, '{}'::jsonb, $4) RETURNING id`, [venueId, proposalId, "a".repeat(64), "b".repeat(64)]);
    }
    const requestId = k.request === "none" ? null : await depositRequest(proposalId, eventNamed(k.request));
    return { proposalId, enquiryId, requestId, dealId };
  }

  /** Where the case's records stand, a new event numbered in the order it appears. */
  async function where(c: PoolClient, seeded: Seeded): Promise<Standing> {
    const made: string[] = [];
    const at = async (table: string, kind: string, id: string | null): Promise<string> => {
      if (id === null) return "none";
      const [row] = (await c.query<{ event_id: string | null; listed: boolean }>(
        `SELECT r.event_id, EXISTS (SELECT 1 FROM event_link_reviews l WHERE l.subject_kind = $2 AND l.subject_id = r.id
          AND l.resolved_at IS NULL AND l.binding_review_id IS NULL) AS listed FROM ${table} r WHERE r.id = $1`, [id, kind])).rows;
      if (row === undefined) throw new Error(`No ${kind} ${id}`);
      const eventId = row.event_id;
      if (eventId === null) return row.listed ? "listed" : "no event";
      if (eventId === fixed.events.E1) return "E1";
      if (eventId === fixed.events.E2) return "E2";
      if (eventId === fixed.events.deleted) return "the deleted event";
      if (!made.includes(eventId)) made.push(eventId);
      return `new event ${String(made.indexOf(eventId) + 1)}`;
    };
    return {
      proposal: await at("proposals", "proposal", seeded.proposalId),
      enquiry: await at("enquiries", "enquiry", seeded.enquiryId),
      request: await at("proposal_deposit_requests", "deposit_request", seeded.requestId),
      deal: await at("opportunities", "opportunity", seeded.dealId),
    };
  }

  const eventCount = async (c: PoolClient): Promise<number> =>
    (await c.query<{ count: number }>("SELECT count(*)::int AS count FROM events WHERE venue_id = $1", [fixed.venue.venueId])).rows[0]?.count ?? 0;

  const join = async (c: PoolClient): Promise<void> => { await c.query("SELECT * FROM spine_join_old_records()"); };

  async function write(c: PoolClient, seeded: Seeded): Promise<void> {
    const conn: Database = drizzle(c, { schema });
    const [row] = await conn.select().from(schema.proposals).where(eq(schema.proposals.id, seeded.proposalId));
    if (row === undefined) throw new Error("No proposal");
    const answered = await ensureProposalEvent(conn, row, fixed.venue.admin.id);
    const [after] = await conn.select().from(schema.proposals).where(eq(schema.proposals.id, seeded.proposalId));
    if (after?.eventId !== answered) throw new Error("The writer's answer is not what it stored");
  }

  /** What is wrong with a case, or null. */
  async function run(c: PoolClient, k: Case): Promise<string | null> {
    await c.query("BEGIN");
    try {
      const seeded = await seed(c, k);
      const eventsBefore = await eventCount(c);
      await c.query("SAVEPOINT seeded");
      await join(c);
      const alone = await where(c, seeded);
      await c.query("ROLLBACK TO SAVEPOINT seeded");
      await write(c, seeded);
      const wrote = await where(c, seeded);
      const made = await eventCount(c) - eventsBefore;
      await join(c);
      const after = await where(c, seeded);
      ran += 1;

      const wrong: string[] = [];
      if (wrote.proposal === "no event") {
        if (made !== 0) wrong.push("it left the proposal with no event and made one");
        if (alone.proposal !== "no event" && alone.proposal !== "listed" && alone.enquiry !== "listed") {
          if (waitsForADeal(k) || overBesideAnOpenEnquiry(k)) waited += 1;
          else wrong.push("it left to the join a proposal it should have given its event");
        }
      } else {
        gaveAnEvent += 1;
        if (wrote.proposal !== alone.proposal) wrong.push("it gave the proposal another event");
        if (wrote.enquiry !== alone.enquiry) wrong.push("it left its enquiry elsewhere");
        if (made !== (wrote.proposal.startsWith("new") ? 1 : 0)) wrong.push(`it made ${String(made)} events`);
      }
      if (wrote.enquiry !== "no event" && wrote.enquiry !== alone.enquiry) wrong.push("it moved its enquiry");
      if (wrote.request !== "no event" && wrote.request !== alone.request) wrong.push("it moved its deposit request");
      if (shown(after) !== shown(alone)) wrong.push("the join after it arrives elsewhere");
      return wrong.length === 0 ? null
        : `${nameOf(k)}\n  ${wrong.join("; ")}\n  join alone: ${shown(alone)}\n  writer:     ${shown(wrote)}\n  then join:  ${shown(after)}`;
    } finally {
      await c.query("ROLLBACK");
    }
  }

  for (const enquiry of ENQUIRIES) {
    for (const deal of DEALS) {
      const cases = casesOf(enquiry, deal);
      if (cases.length === 0) continue;
      it(`enquiry ${enquiry}, deal ${deal}: ${String(cases.length)} cases`, async () => {
        const c = await pool.connect();
        const failures: string[] = [];
        try {
          for (const k of cases) {
            const wrong = await run(c, k);
            if (wrong !== null) failures.push(wrong);
          }
        } finally {
          c.release();
        }
        expect(failures.slice(0, 12), `${String(failures.length)} of ${String(cases.length)} cases differ`).toEqual([]);
      }, 600_000);
    }
  }

  it("the cases met every kind of answer", () => {
    // A generator that made nothing, or a writer that always abstained, would pass every case above.
    expect(ran).toBeGreaterThan(400);
    expect(gaveAnEvent).toBeGreaterThan(ran / 6);
    expect(waited).toBeGreaterThan(0);
  });
});
