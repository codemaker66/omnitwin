import { randomUUID } from "node:crypto";
import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import type { Pool, PoolClient } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { ProposalEventSchema } from "@omnitwin/types";
import { crmRoutes } from "../routes/crm.js";
import { enquiryRoutes } from "../routes/enquiries.js";
import { opportunityRoutes } from "../routes/opportunities.js";
import { proposalRoutes } from "../routes/proposals.js";
import { ErasureMovedOn, eraseLockedPerson } from "../services/people-erasure.js";
import { lockPerson } from "../services/people-records.js";
import { sqlStateOf } from "../utils/sql-state.js";
import {
  deal as dealIn,
  event as eventIn,
  link,
  openSpineDatabase,
  platformTarget,
  proposal as proposalIn,
  venue as venueIn,
  type SpineDatabase,
  type SpineVenue,
} from "./helpers/event-spine-fixtures.js";

// ---------------------------------------------------------------------------
// "Write the proposal" on an enquiry (POST /crm/from-enquiry/:id/proposal):
// one press from the enquiry to its draft. What is held here: the press writes
// what the steps by hand write, line for line; however often, by whoever and
// at whatever moment it is pressed there is one deal and one proposal; whoever
// may not, or an enquiry that takes none, leaves nothing behind; and beside a
// withdrawal or an erasure in the same moment no answer is a 500 and no erased
// person comes back.
//
// The suite runs on a throwaway database of its own (openSpineDatabase); the
// shared platform database is only the door to the cluster.
// ---------------------------------------------------------------------------

const target = platformTarget();
const LABEL = "write_proposal";
const APPLICATION_NAME = `spine_${LABEL}`;
const ROUNDS = 8;

const AnswerSchema = z.object({
  data: z.object({
    created: z.boolean(),
    proposal: z.object({
      id: z.uuid(), title: z.string(), status: z.string(), currentVersion: z.number(), createdBy: z.uuid().nullable(),
      opportunityId: z.uuid().nullable(), enquiryId: z.uuid().nullable(), configurationId: z.uuid().nullable(), eventId: z.uuid().nullable(),
    }),
    opportunity: z.object({
      id: z.uuid(), title: z.string(), stage: z.string(), nextAction: z.string().nullable(), nextActionDueAt: z.string().nullable(), eventId: z.uuid().nullable(),
    }),
  }),
});
type Written = z.infer<typeof AnswerSchema>["data"];

type Headers = { readonly authorization: string };

describe.skipIf(target === undefined)("Write the proposal, from an enquiry", { timeout: 60_000 }, () => {
  let spine: SpineDatabase | undefined;
  let pool: Pool;
  let server: FastifyInstance | undefined;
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
    await server.register(crmRoutes, { db: spine.db, prefix: "/crm" });
    await server.register(opportunityRoutes, { db: spine.db, prefix: "/opportunities" });
    await server.register(proposalRoutes, { db: spine.db, prefix: "/proposals" });
    await server.ready();
  }, 180_000);
  afterAll(async () => { await server?.close(); await spine?.close(); }, 120_000);
  // A deadlock or a missed conflict answers a 500: none may, in any case.
  afterEach(() => { expect(serverErrors.splice(0)).toEqual([]); });

  function bearer(actor: { readonly id: string; readonly role: string; readonly venueId: string | null }): Headers {
    return { authorization: `Bearer ${JSON.stringify({ platformRole: "none", ...actor, email: `${actor.id}@write-proposal.invalid` })}` };
  }

  function call(method: "POST" | "PATCH", headers: Headers | undefined, url: string, payload?: Record<string, unknown>): Promise<LightMyRequestResponse> {
    if (server === undefined) throw new Error("No server");
    return server.inject({ method, url, ...(headers === undefined ? {} : { headers: { ...headers } }), ...(payload === undefined ? {} : { payload }) });
  }

  const pressRaw = (headers: Headers | undefined, enquiryId: string): Promise<LightMyRequestResponse> =>
    call("POST", headers, `/crm/from-enquiry/${enquiryId}/proposal`);

  /** The press by the venue's coordinator, answered with the proposal. */
  async function press(v: SpineVenue, enquiryId: string, status: 200 | 201): Promise<Written> {
    const response = await pressRaw(bearer(v.admin), enquiryId);
    expect(response.statusCode, response.body).toBe(status);
    const { data } = AnswerSchema.parse(response.json());
    expect(data.created).toBe(status === 201);
    return data;
  }

  /** A colleague of the venue, in the role named. */
  async function colleague(venueId: string, role: string): Promise<Headers> {
    const id = randomUUID();
    await pool.query("INSERT INTO users (id, email, name, role, venue_id) VALUES ($1, $2, 'Fixture colleague', $3, $4)",
      [id, `${id}@write-proposal.invalid`, role, venueId]);
    return bearer({ id, role, venueId });
  }

  interface EnquiryInput {
    readonly name?: string;
    readonly state?: string;
    readonly eventType?: string;
    readonly configurationId?: string | null;
    readonly contactId?: string | null;
  }

  /** An enquiry for the hall: a wedding for 120 on 14 November 2031, unless said. */
  async function enquiry(v: SpineVenue, input: EnquiryInput = {}): Promise<string> {
    const id = randomUUID();
    await pool.query(`INSERT INTO enquiries (id, venue_id, space_id, state, name, email, event_type, preferred_date, estimated_guests, configuration_id, contact_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, '2031-11-14', 120, $8, $9)`,
    [id, v.venueId, v.rooms.hall, input.state ?? "submitted", input.name ?? "Fixture enquirer", `${id}@write-proposal.invalid`, input.eventType ?? "wedding",
      input.configurationId ?? null, input.contactId ?? null]);
    return id;
  }

  async function layout(v: SpineVenue): Promise<string> {
    const [plan] = (await pool.query<{ id: string }>(
      "INSERT INTO configurations (space_id, venue_id, name, layout_style) VALUES ($1, $2, 'Fixture plan', 'dinner-rounds') RETURNING id",
      [v.rooms.hall, v.venueId])).rows;
    if (plan === undefined) throw new Error("Plan fixture missing");
    return plan.id;
  }

  /** How many rows of each kind the press can write stand at the venue. */
  async function standing(v: SpineVenue): Promise<Record<string, number>> {
    const [row] = (await pool.query<Record<string, number>>(`SELECT
      (SELECT count(*)::int FROM opportunities WHERE venue_id = $1) AS deals,
      (SELECT count(*)::int FROM proposals WHERE venue_id = $1) AS proposals,
      (SELECT count(*)::int FROM contacts WHERE venue_id = $1) AS people,
      (SELECT count(*)::int FROM client_accounts WHERE venue_id = $1) AS accounts,
      (SELECT count(*)::int FROM events WHERE venue_id = $1) AS events,
      (SELECT count(*)::int FROM activities WHERE venue_id = $1) AS notes,
      (SELECT count(*)::int FROM follow_up_tasks t JOIN opportunities o ON o.id = t.opportunity_id WHERE o.venue_id = $1) AS tasks,
      (SELECT count(*)::int FROM opportunity_status_history h JOIN opportunities o ON o.id = h.opportunity_id WHERE o.venue_id = $1) AS moves`,
    [v.venueId])).rows;
    if (row === undefined) throw new Error("Nothing was counted");
    return row;
  }

  interface Move { readonly from_stage: string; readonly to_stage: string; readonly note: string | null; readonly changed_by: string | null }

  /** The deal's moves in the order the desk's timeline reads them, oldest first. */
  async function moves(dealId: string): Promise<readonly Move[]> {
    return (await pool.query<Move>(`SELECT from_stage, to_stage, note, changed_by FROM opportunity_status_history
      WHERE opportunity_id = $1 ORDER BY created_at, id`, [dealId])).rows;
  }

  async function blocked(count: number): Promise<void> {
    await expect.poll(async () => Number((await pool.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'",
      [APPLICATION_NAME])).rows[0]?.count), { timeout: 15_000 }).toBeGreaterThanOrEqual(count);
  }

  /** Runs `meanwhile` while a transaction that has done `work` is open, and commits it after. */
  async function whileOpen(work: (client: PoolClient) => Promise<void>, meanwhile: () => Promise<void>): Promise<void> {
    const client = await pool.connect();
    await client.query("BEGIN");
    try {
      await work(client);
      await meanwhile();
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  // -- What it writes ----------------------------------------------------------

  it("writes what the steps by hand write: the deal, its moves and its next step, and the draft with the deal's links and event", async () => {
    const v = await venueIn(pool, "as by hand");
    const plan = await layout(v);
    const theirs = await enquiry(v, { name: "Fiona Baird", configurationId: plan });

    const pressed = await press(v, theirs, 201);
    expect(pressed.proposal).toMatchObject({
      title: "Wedding — Fiona Baird proposal", status: "draft", currentVersion: 0, createdBy: v.admin.id,
      opportunityId: pressed.opportunity.id, enquiryId: theirs, configurationId: plan,
    });
    expect(pressed.opportunity).toMatchObject({ title: "Wedding — Fiona Baird", stage: "proposal_drafting", nextActionDueAt: null });
    // One event for the enquiry, its deal and its proposal, and it is what is stored.
    expect(pressed.proposal.eventId).not.toBeNull();
    expect(pressed.opportunity.eventId).toBe(pressed.proposal.eventId);
    expect((await pool.query("SELECT event_id FROM enquiries WHERE id = $1 UNION ALL SELECT event_id FROM proposals WHERE id = $2",
      [theirs, pressed.proposal.id])).rows).toEqual([{ event_id: pressed.proposal.eventId }, { event_id: pressed.proposal.eventId }]);

    // The same by hand, at a venue of its own: Create opportunity, Mark qualified, Draft a proposal and the move it makes.
    const w = await venueIn(pool, "by hand");
    const same = await enquiry(w, { name: "Fiona Baird", configurationId: await layout(w) });
    const by = bearer(w.admin);
    const opened = await call("POST", by, `/crm/from-enquiry/${same}`);
    const dealId = opened.json<{ data: { opportunity: { id: string } } }>().data.opportunity.id;
    expect((await call("PATCH", by, `/opportunities/${dealId}`, { stage: "qualified", note: null })).statusCode).toBe(200);
    const drafted = await call("POST", by, "/proposals", { venueId: w.venueId, opportunityId: dealId, title: "Wedding — Fiona Baird proposal" });
    expect(drafted.statusCode, drafted.body).toBe(201);
    const moved = await call("PATCH", by, `/opportunities/${dealId}`, { stage: "proposal_drafting", note: "Proposal draft created" });
    const handDeal = moved.json<{ data: { nextAction: string } }>().data;

    expect(pressed.opportunity.nextAction).toBe(handDeal.nextAction);
    const asRoles = (rows: readonly Move[], actor: string) => rows.map((row) => ({ ...row, changed_by: row.changed_by === actor ? "the presser" : row.changed_by }));
    expect(asRoles(await moves(pressed.opportunity.id), v.admin.id)).toEqual(asRoles(await moves(dealId), w.admin.id));
    expect(await standing(v)).toEqual(await standing(w));
  });

  it("names a proposal by the whole deal where that fits, and never past what its title holds", async () => {
    const v = await venueIn(pool, "long name");
    const { proposal, opportunity } = await press(v, await enquiry(v, { name: "Ailsa ".repeat(33).trim() }), 201);
    expect(opportunity.title.length).toBeGreaterThan(195);
    expect(proposal.title.length).toBeLessThanOrEqual(200);
    expect(proposal.title).toMatch(/^Wedding — Ailsa .*… proposal$/u);
  });

  it("drafts on the deal the enquiry already has, and moves it on only from the stages before drafting", async () => {
    const v = await venueIn(pool, "existing deals");
    const expected = {
      new: { stage: "proposal_drafting", moves: [["new", "qualified", null], ["qualified", "proposal_drafting", "Proposal draft created"]] },
      qualified: { stage: "proposal_drafting", moves: [["qualified", "proposal_drafting", "Proposal draft created"]] },
      proposal_drafting: { stage: "proposal_drafting", moves: [] },
      proposal_sent: { stage: "proposal_sent", moves: [] },
      negotiation: { stage: "negotiation", moves: [] },
      won: { stage: "won", moves: [] },
    } as const;
    for (const stage of ["new", "qualified", "proposal_drafting", "proposal_sent", "negotiation", "won"] as const) {
      const theirs = await enquiry(v);
      const dealId = await dealIn(pool, v.venueId, stage, theirs);
      await pool.query("UPDATE opportunities SET next_action = 'Ring them on Monday', next_action_due_at = now() WHERE id = $1", [dealId]);
      const { proposal, opportunity } = await press(v, theirs, 201);
      expect(proposal.opportunityId, stage).toBe(dealId);
      expect(opportunity.stage, stage).toBe(expected[stage].stage);
      expect((await moves(dealId)).map((move) => [move.from_stage, move.to_stage, move.note]), stage).toEqual(expected[stage].moves);
      // A step somebody wrote stays with a deal that does not move.
      if (expected[stage].moves.length === 0) expect(opportunity.nextAction, stage).toBe("Ring them on Monday");
      else expect(opportunity.nextActionDueAt, stage).toBeNull();
    }
  });

  // -- One proposal, whoever presses, however often ----------------------------

  it("tells whoever writes it what the client is booked for, by room and by the venue's day, and who asked", async () => {
    const v = await venueIn(pool, "booked elsewhere");
    const theirs = await enquiry(v, { name: "Fiona Baird", state: "approved" });
    const { proposal } = await press(v, theirs, 201);
    const beside = async (): Promise<unknown> => {
      const response = await server?.inject({ method: "GET", url: `/proposals/${proposal.id}/event`, headers: bearer(v.admin) });
      expect(response?.statusCode, response?.body).toBe(200);
      const { booked, askedBy } = z.object({ data: ProposalEventSchema }).parse(response?.json()).data;
      return { booked, askedBy };
    };
    expect(await beside()).toEqual({ booked: [], askedBy: "Fiona Baird" });
    const book = async (room: string, from: string, to: string, over: { kind?: string; eventId?: string | null; enquiryId?: string | null } = {}): Promise<void> => {
      await pool.query(`INSERT INTO bookings (venue_id, space_id, enquiry_id, event_id, kind, status, title, starts_at, ends_at, created_by, rank, decision_at, next_action, next_action_due_at)
        VALUES ($1, $2, $3, $4, $5::text, 'active', 'Fixture', $6, $7, $8, CASE WHEN $5::text = 'hold' THEN 1 END, CASE WHEN $5::text = 'hold' THEN $6::timestamptz - interval '9 days' END,
          CASE WHEN $5::text = 'hold' THEN 'Ring them' END, CASE WHEN $5::text = 'hold' THEN $6::timestamptz - interval '12 days' END)`,
      [v.venueId, room, over.enquiryId === undefined ? theirs : over.enquiryId, over.eventId === undefined ? proposal.eventId : over.eventId, over.kind ?? "ink", from, to, v.admin.id]);
    };
    // A hold is no booking yet, and somebody else's says nothing of this client.
    await book(v.rooms.saloon, "2031-11-20T12:00:00Z", "2031-11-20T23:00:00Z", { kind: "hold" });
    await book(v.rooms.saloon, "2031-11-19T12:00:00Z", "2031-11-19T23:00:00Z", { enquiryId: null, eventId: await eventIn(pool, v.venueId, "Somebody else") });
    // Their own booking for another event of theirs is not what this proposal is for.
    await book(v.rooms.saloon, "2031-11-18T12:00:00Z", "2031-11-18T23:00:00Z", { eventId: await eventIn(pool, v.venueId, "Their other event") });
    expect(await beside()).toMatchObject({ booked: [] });
    // Half past one in the morning is still the evening before, by the Diary's day.
    await book(v.rooms.saloon, "2031-11-22T01:30:00Z", "2031-11-22T03:30:00Z");
    expect(await beside()).toMatchObject({ booked: [{ spaceId: v.rooms.saloon, day: "2031-11-21" }] });
    // One that is over is said no more.
    await pool.query("UPDATE bookings SET starts_at = '2026-01-02T12:00:00Z', ends_at = '2026-01-02T20:00:00Z' WHERE kind = 'ink' AND enquiry_id = $1 AND event_id = $2", [theirs, proposal.eventId]);
    expect(await beside()).toMatchObject({ booked: [] });
  });

  it("lands on the one proposal when it is pressed again, by the same person after an answer that never came or by a colleague", async () => {
    const v = await venueIn(pool, "again");
    const theirs = await enquiry(v);
    // The first press's answer is thrown away: what the page knows is nothing.
    const first = await press(v, theirs, 201);
    const before = await standing(v);
    const again = await press(v, theirs, 200);
    expect(again.proposal.id).toBe(first.proposal.id);
    expect(again.opportunity.id).toBe(first.opportunity.id);
    const byColleague = await pressRaw(await colleague(v.venueId, "sales"), theirs);
    expect(byColleague.statusCode, byColleague.body).toBe(200);
    expect(AnswerSchema.parse(byColleague.json()).data.proposal.id).toBe(first.proposal.id);
    expect(await standing(v)).toEqual(before);
  });

  it("makes one deal and one proposal for any number who press at once, beside Create opportunity in the same moment", async () => {
    const v = await venueIn(pool, "at once");
    const sales = await colleague(v.venueId, "sales");
    for (let round = 0; round < ROUNDS; round += 1) {
      const theirs = await enquiry(v);
      const answers = await Promise.all([
        pressRaw(bearer(v.admin), theirs), call("POST", sales, `/crm/from-enquiry/${theirs}`),
        pressRaw(sales, theirs), pressRaw(bearer(v.admin), theirs),
      ]);
      const [first, opened, second, third] = answers;
      const written = [first, second, third].map((answer) => {
        expect([200, 201], answer.body).toContain(answer.statusCode);
        return AnswerSchema.parse(answer.json()).data;
      });
      expect(written.filter((answer) => answer.created)).toHaveLength(1);
      expect(new Set(written.map((answer) => answer.proposal.id)).size).toBe(1);
      const dealId = opened.json<{ data: { opportunity: { id: string } } }>().data.opportunity.id;
      expect(new Set([dealId, ...written.map((answer) => answer.opportunity.id)]).size).toBe(1);
    }
    expect(await standing(v)).toMatchObject({ deals: ROUNDS, proposals: ROUNDS });
  });

  it("opens the newest proposal still in hand, and starts a new one beside those that are over", async () => {
    const v = await venueIn(pool, "in hand");
    for (const status of ["draft", "sent", "changes_requested", "accepted"] as const) {
      const theirs = await enquiry(v);
      const dealId = await dealIn(pool, v.venueId, "proposal_sent", theirs);
      const links = { opportunityId: dealId, enquiryId: theirs };
      const older = await proposalIn(pool, v.venueId, "draft", links);
      await pool.query("UPDATE proposals SET created_at = now() - interval '2 days' WHERE id = $1", [older]);
      const inHand = await proposalIn(pool, v.venueId, status, links);
      await pool.query("UPDATE proposals SET created_at = now() - interval '1 day' WHERE id = $1", [inHand]);
      await proposalIn(pool, v.venueId, "withdrawn", links);
      const { proposal } = await press(v, theirs, 200);
      expect(proposal, status).toMatchObject({ id: inHand, status });
    }
    for (const status of ["declined", "expired", "withdrawn", "archived"] as const) {
      const theirs = await enquiry(v);
      const dealId = await dealIn(pool, v.venueId, "negotiation", theirs);
      const over = await proposalIn(pool, v.venueId, status, { opportunityId: dealId, enquiryId: theirs });
      const { proposal } = await press(v, theirs, 201);
      expect(proposal.id, status).not.toBe(over);
      expect(proposal.status, status).toBe("draft");
    }
    // One that was removed is not in hand either.
    const theirs = await enquiry(v);
    const dealId = await dealIn(pool, v.venueId, "qualified", theirs);
    const removed = await proposalIn(pool, v.venueId, "draft", { opportunityId: dealId, enquiryId: theirs });
    await pool.query("UPDATE proposals SET deleted_at = now() WHERE id = $1", [removed]);
    expect((await press(v, theirs, 201)).proposal.id).not.toBe(removed);
  });

  it("lands on a proposal that the pipeline is making for the same deal in the same moment", async () => {
    const v = await venueIn(pool, "beside the pipeline");
    const theirs = await enquiry(v);
    const dealId = await dealIn(pool, v.venueId, "qualified", theirs);
    let made = "";
    let pressing: Promise<LightMyRequestResponse> | undefined;
    await whileOpen(async (client) => {
      // As POST /proposals writes it: the enquiry held, then the row.
      await client.query("SELECT id FROM enquiries WHERE id = $1 FOR NO KEY UPDATE", [theirs]);
      made = await proposalIn(client, v.venueId, "draft", { opportunityId: dealId, enquiryId: theirs });
    }, async () => {
      pressing = pressRaw(bearer(v.admin), theirs);
      await blocked(1);
    });
    const answer = await pressing;
    expect(answer?.statusCode, answer?.body).toBe(200);
    expect(AnswerSchema.parse(answer?.json()).data.proposal.id).toBe(made);
  });

  it("lands on the deal that is still open, though a lost one of the same enquiry is newer", async () => {
    const v = await venueIn(pool, "two deals");
    const theirs = await enquiry(v);
    const open = await dealIn(pool, v.venueId, "qualified", theirs);
    await pool.query("UPDATE opportunities SET created_at = now() - interval '3 days' WHERE id = $1", [open]);
    await dealIn(pool, v.venueId, "lost", theirs);
    expect((await press(v, theirs, 201)).opportunity.id).toBe(open);
  });

  // -- Who may, and which enquiries --------------------------------------------

  it("is for the venue's own commercial team: nobody else is answered with anything, and nothing is written", async () => {
    const v = await venueIn(pool, "rights");
    const elsewhere = await venueIn(pool, "rights, another venue");
    const theirs = await enquiry(v);
    const before = await standing(v);
    expect((await pressRaw(undefined, theirs)).statusCode).toBe(401);
    for (const actor of [
      await colleague(v.venueId, "hallkeeper"), bearer(elsewhere.admin), await colleague(elsewhere.venueId, "staff"),
      await colleague(elsewhere.venueId, "sales"), bearer({ id: randomUUID(), role: "planner", venueId: null }),
    ]) {
      const refused = await pressRaw(actor, theirs);
      expect(refused.statusCode, refused.body).toBe(403);
      expect(refused.json()).toEqual({ error: "Only the venue commercial team can write a proposal for an enquiry", code: "FORBIDDEN" });
    }
    expect(await standing(v)).toEqual(before);
    for (const role of ["staff", "sales", "manager"]) {
      const allowed = await pressRaw(await colleague(v.venueId, role), await enquiry(v));
      expect(allowed.statusCode, `${role}: ${allowed.body}`).toBe(201);
    }
  });

  it("tells one that is not there apart from an API without the route, which answers a plain NOT_FOUND", async () => {
    const v = await venueIn(pool, "not there");
    const gone = await pressRaw(bearer(v.admin), randomUUID());
    expect(gone.statusCode).toBe(404);
    expect(gone.json()).toEqual({ error: "This enquiry is no longer here, so no proposal was started.", code: "ENQUIRY_NOT_FOUND" });
    expect((await pressRaw(bearer(v.admin), "not-an-id")).statusCode).toBe(400);
  });

  it.each([
    ["one that was not sent", { state: "draft" }, "ENQUIRY_NOT_SENT", "This enquiry has not been sent yet, so no proposal was started."],
    ["a request that books nothing", { eventType: "venue-access" }, "NOT_A_BOOKING_ENQUIRY", "This request asks to book nothing, so no proposal was started."],
    ["one that was declined", { state: "rejected" }, "ENQUIRY_CLOSED", "This enquiry has been declined, so no proposal was started."],
    ["one that the client withdrew", { state: "withdrawn" }, "ENQUIRY_CLOSED", "The client has withdrawn this enquiry, so no proposal was started."],
    ["an archived one", { state: "archived" }, "ENQUIRY_CLOSED", "This enquiry is archived, so no proposal was started."],
  ] as const)("starts none from %s, and leaves no deal, person or event behind", async (_which, input, code, error) => {
    const v = await venueIn(pool, `refused ${code}`);
    const theirs = await enquiry(v, input);
    const before = await standing(v);
    const refused = await pressRaw(bearer(v.admin), theirs);
    expect(refused.statusCode).toBe(422);
    expect(refused.json()).toEqual({ error, code });
    expect(await standing(v)).toEqual(before);
    // Nor on a deal that it has already.
    await dealIn(pool, v.venueId, "qualified", theirs);
    const beside = await standing(v);
    expect((await pressRaw(bearer(v.admin), theirs)).json()).toEqual({ error, code });
    expect(await standing(v)).toEqual(beside);
  });

  it("still opens the proposal in hand of an enquiry that has been closed since", async () => {
    const v = await venueIn(pool, "closed since");
    const theirs = await enquiry(v);
    const { proposal } = await press(v, theirs, 201);
    await pool.query("UPDATE enquiries SET state = 'archived' WHERE id = $1", [theirs]);
    expect((await press(v, theirs, 200)).proposal.id).toBe(proposal.id);
  });

  it.each([["lost", "marked lost"], ["archived", "archived"]] as const)("starts none on a deal that is %s, says so, and names the deal", async (stage, words) => {
    const v = await venueIn(pool, `deal ${stage}`);
    const theirs = await enquiry(v);
    const dealId = await dealIn(pool, v.venueId, stage, theirs);
    const before = await standing(v);
    const refused = await pressRaw(bearer(v.admin), theirs);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({
      error: `The deal for this enquiry is ${words}, so no proposal was started. To quote for them again, open a new deal in the pipeline.`,
      code: "DEAL_CLOSED", dealId,
    });
    expect(await standing(v)).toEqual(before);
  });

  it("is refused in the words of Create opportunity when the enquiry's event has another open deal, and keeps nothing", async () => {
    const v = await venueIn(pool, "open deal");
    const event = await eventIn(pool, v.venueId, "Theirs");
    const other = await dealIn(pool, v.venueId, "proposal_sent");
    await link(pool, "opportunities", other, event);
    const theirs = await enquiry(v);
    await link(pool, "enquiries", theirs, event);
    const before = await standing(v);
    const refused = await pressRaw(bearer(v.admin), theirs);
    const today = await call("POST", bearer(v.admin), `/crm/from-enquiry/${theirs}`);
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toMatchObject({ code: "EVENT_HAS_OPEN_DEAL", dealId: other });
    expect(refused.json()).toEqual(today.json());
    expect(await standing(v)).toEqual(before);
  });

  // -- In the same moment as something else ------------------------------------

  it("sees a withdrawal that came first: no proposal is started, and the deal made on the way is not kept", async () => {
    const v = await venueIn(pool, "withdrawn first");
    const theirs = await enquiry(v);
    const before = await standing(v);
    let pressing: Promise<LightMyRequestResponse> | undefined;
    await whileOpen(async (client) => { await client.query("UPDATE enquiries SET state = 'withdrawn' WHERE id = $1", [theirs]); }, async () => {
      pressing = pressRaw(bearer(v.admin), theirs);
      await blocked(1);
    });
    const answer = await pressing;
    expect(answer?.statusCode, answer?.body).toBe(422);
    expect(answer?.json()).toMatchObject({ code: "ENQUIRY_CLOSED" });
    expect(await standing(v)).toEqual(before);
  });

  it("sees a deal marked lost in the same moment, and does not bring it back", async () => {
    const v = await venueIn(pool, "lost first");
    const theirs = await enquiry(v);
    const dealId = await dealIn(pool, v.venueId, "qualified", theirs);
    let pressing: Promise<LightMyRequestResponse> | undefined;
    await whileOpen(async (client) => { await client.query("UPDATE opportunities SET stage = 'lost' WHERE id = $1", [dealId]); }, async () => {
      pressing = pressRaw(bearer(v.admin), theirs);
      await blocked(1);
    });
    const answer = await pressing;
    expect(answer?.statusCode, answer?.body).toBe(409);
    expect(answer?.json()).toMatchObject({ code: "DEAL_CLOSED", dealId });
    expect((await pool.query("SELECT stage FROM opportunities WHERE id = $1", [dealId])).rows).toEqual([{ stage: "lost" }]);
    expect(await standing(v)).toMatchObject({ deals: 1, proposals: 0 });
  });

  it("beside a decision in the same moment, whichever is first, ends with both answered and one deal at most", async () => {
    const v = await venueIn(pool, "beside a decision");
    for (let round = 0; round < ROUNDS; round += 1) {
      const theirs = await enquiry(v, { state: "under_review" });
      const [pressed, decided] = await Promise.all([
        pressRaw(bearer(v.admin), theirs),
        call("POST", bearer(v.admin), `/enquiries/${theirs}/transition`, { status: "archived" }),
      ]);
      expect([200, 422], decided.body).toContain(decided.statusCode);
      expect([201, 422], pressed.body).toContain(pressed.statusCode);
      const [row] = (await pool.query<{ deals: number; drafts: number }>(`SELECT
        (SELECT count(*)::int FROM opportunities WHERE source_enquiry_id = $1) AS deals,
        (SELECT count(*)::int FROM proposals WHERE enquiry_id = $1) AS drafts`, [theirs])).rows;
      expect(row).toEqual(pressed.statusCode === 201 ? { deals: 1, drafts: 1 } : { deals: 0, drafts: 0 });
    }
  });

  /** The person's erasure, as its route runs it: again when something of theirs moved between its reads and its locks. */
  async function erase(v: SpineVenue, personId: string, hold?: () => Promise<void>): Promise<void> {
    const db = spine?.db;
    if (db === undefined) throw new Error("No database");
    for (let attempt = 0; attempt < 8; attempt += 1) {
      try {
        const outcome = await db.transaction(async (tx) => {
          const lock = await lockPerson(tx, v.venueId, personId);
          if (lock.state !== "live") throw new Error("The person is not live");
          const erased = await eraseLockedPerson(tx, lock.row, { actorUserId: v.admin.id, now: new Date() });
          await hold?.();
          return erased;
        });
        expect(outcome.ok).toBe(true);
        return;
      } catch (error) {
        if (!(error instanceof ErasureMovedOn) && sqlStateOf(error) !== "40P01") throw error;
      }
    }
    throw new Error("The erasure never went through");
  }

  /** In how many rows of the tables that the press writes the text stands. */
  async function named(v: SpineVenue, text: string): Promise<Record<string, number>> {
    const [row] = (await pool.query<Record<string, number>>(`SELECT
      (SELECT count(*)::int FROM enquiries r WHERE r.venue_id = $1 AND strpos(row_to_json(r)::text, $2) > 0) AS enquiries,
      (SELECT count(*)::int FROM contacts r WHERE r.venue_id = $1 AND strpos(row_to_json(r)::text, $2) > 0) AS people,
      (SELECT count(*)::int FROM client_accounts r WHERE r.venue_id = $1 AND strpos(row_to_json(r)::text, $2) > 0) AS accounts,
      (SELECT count(*)::int FROM opportunities r WHERE r.venue_id = $1 AND strpos(row_to_json(r)::text, $2) > 0) AS deals,
      (SELECT count(*)::int FROM proposals r WHERE r.venue_id = $1 AND strpos(row_to_json(r)::text, $2) > 0) AS proposals,
      (SELECT count(*)::int FROM events r WHERE r.venue_id = $1 AND strpos(row_to_json(r)::text, $2) > 0) AS events`, [v.venueId, text])).rows;
    if (row === undefined) throw new Error("Nothing was counted");
    return row;
  }
  const NOWHERE = { enquiries: 0, people: 0, accounts: 0, deals: 0, proposals: 0, events: 0 };

  async function person(v: SpineVenue, name: string): Promise<string> {
    const [row] = (await pool.query<{ id: string }>("INSERT INTO contacts (venue_id, name) VALUES ($1, $2) RETURNING id", [v.venueId, name])).rows;
    if (row === undefined) throw new Error("Person fixture missing");
    return row.id;
  }

  it.each([["with no deal yet", false], ["with a deal already", true]] as const)(
    "waits for an erasure that came first, %s, and never brings the person back", async (_which, hasDeal) => {
      const v = await venueIn(pool, "erased first");
      const isla = await person(v, "Morven Lastname");
      const theirs = await enquiry(v, { name: "Morven Lastname", contactId: isla });
      if (hasDeal) await dealIn(pool, v.venueId, "qualified", theirs);
      const before = await standing(v);
      let pressing: Promise<LightMyRequestResponse> | undefined;
      await erase(v, isla, async () => {
        pressing ??= pressRaw(bearer(v.admin), theirs);
        await blocked(1);
      });
      const answer = await pressing;
      expect(answer?.statusCode, answer?.body).toBe(404);
      expect(answer?.json()).toMatchObject({ code: "ENQUIRY_NOT_FOUND" });
      expect(await named(v, "Morven Lastname")).toEqual(NOWHERE);
      expect(await standing(v)).toMatchObject({ deals: before["deals"], proposals: 0 });
    });

  it("beside an erasure in the same moment, whichever is first, leaves the name nowhere and answers no 500", async () => {
    const v = await venueIn(pool, "beside an erasure");
    for (let round = 0; round < ROUNDS; round += 1) {
      const name = `Catriona Round${String(round)}x`;
      const theirPerson = await person(v, name);
      const theirs = await enquiry(v, { name, contactId: theirPerson });
      const [pressed] = await Promise.all([pressRaw(bearer(v.admin), theirs), erase(v, theirPerson)]);
      expect([201, 404, 409], pressed.body).toContain(pressed.statusCode);
      expect(await named(v, name), `round ${String(round)}, press answered ${String(pressed.statusCode)}`).toEqual(NOWHERE);
      expect((await pressRaw(bearer(v.admin), theirs)).statusCode).toBe(404);
    }
  });
});
