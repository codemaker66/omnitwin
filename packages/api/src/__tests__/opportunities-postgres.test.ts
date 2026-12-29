import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { opportunityRoutes } from "../routes/opportunities.js";
import { nextActionForStage } from "../services/deal-next-action.js";

// ---------------------------------------------------------------------------
// Opportunity list and detail on isolated PostgreSQL.
//
// The list was ordered by `updated_at` ASC — oldest first — with limit/offset
// paging over a non-unique sort key, so two rows sharing a timestamp could
// appear on both pages or on neither. The detail bundle's follow-ups were
// ordered oldest-first while the board showed newest-first, so the same tasks
// read in opposite directions on two screens.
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
    throw new Error("Opportunity tests require their explicit isolated loopback database");
  }
}

const VENUE = "22222222-2222-4222-8222-222222222222";
const OTHER_VENUE = "22222222-2222-4222-8222-222222222999";
const STAFF = "33333333-3333-4333-8333-333333333333";

function opportunityId(suffix: number): string {
  return `bbbbbbbb-0000-4000-8000-0000000000${suffix.toString().padStart(2, "0")}`;
}

function headers(role = "staff", venueId: string | null = VENUE): { authorization: string } {
  return {
    authorization: `Bearer ${JSON.stringify({
      id: STAFF, email: "fixture@example.test", role, platformRole: "none", venueId,
    })}`,
  };
}

interface ListBody {
  readonly data: readonly { readonly id: string; readonly title: string }[];
  readonly meta: { readonly total: number; readonly limit: number; readonly offset: number };
}

interface DetailBody {
  readonly data: {
    readonly opportunity: { readonly id: string };
    readonly tasks: readonly { readonly title: string }[];
    readonly proposals: readonly { readonly title: string }[];
  };
}

describe.skipIf(testUrl === undefined)("opportunities on isolated PostgreSQL", () => {
  let pool: Pool;
  let server: FastifyInstance;
  const fixtureSchema = `opportunities_${randomUUID().replaceAll("-", "")}`;
  const tables: PgTable[] = [
    schema.opportunities, schema.followUpTasks, schema.activities,
    schema.opportunityStatusHistory, schema.proposals, schema.proposalVersions,
    schema.users, schema.contacts, schema.clientAccounts, schema.enquiries, schema.spaces, schema.quotes, schema.venueBillingDetails,
    // A deal timeline reads who won a lost deal (the competitor watch).
    schema.competitorVenues, schema.competitorLosses,
    // A new deal is given its event as it is made.
    schema.venues, schema.events, schema.eventPhases,
  ];

  beforeAll(async () => {
    pool = new Pool({
      connectionString: testUrl, application_name: fixtureSchema, max: 4,
      options: `-c search_path=${fixtureSchema}`,
    });
    await pool.query(`CREATE SCHEMA "${fixtureSchema}"`);
    // Columns derive from the real Drizzle schema; no production migration or
    // data is touched.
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
    const db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(opportunityRoutes, { db, prefix: "/opportunities" });
    await server.ready();
  }, 120_000);

  beforeEach(async () => {
    await pool.query("TRUNCATE opportunities, follow_up_tasks, activities, opportunity_status_history, proposals, proposal_versions, users, contacts, client_accounts, enquiries, spaces, quotes, competitor_venues, competitor_losses, venues, events, event_phases");
    await pool.query("INSERT INTO venues (id, name, slug, address, timezone) VALUES ($1, 'The hall', 'the-hall', '1 Hall Street', 'Europe/London')", [VENUE]);
    for (let index = 1; index <= 4; index += 1) {
      await pool.query(
        `INSERT INTO opportunities (id, venue_id, title, stage, estimated_value_minor, currency, next_action, created_at, updated_at)
         VALUES ($1, $2, $3, 'qualified', 100000, 'GBP', 'Follow up', $4, $4)`,
        [opportunityId(index), VENUE, `Opportunity ${String(index)}`, `2026-09-0${String(index)}T10:00:00.000Z`],
      );
    }
    await pool.query(
      `INSERT INTO opportunities (id, venue_id, title, stage, estimated_value_minor, currency, next_action, created_at, updated_at)
       VALUES ($1, $2, 'Other venue', 'qualified', 100000, 'GBP', 'Follow up', now(), now())`,
      [opportunityId(90), OTHER_VENUE],
    );
  }, 60_000);

  afterAll(async () => {
    if (server !== undefined) await server.close();
    if (pool !== undefined) {
      // Only the random schema created by this invocation is removed.
      await pool.query(`DROP SCHEMA IF EXISTS "${fixtureSchema}" CASCADE`);
      await pool.end();
    }
  }, 60_000);

  async function list(query = ""): Promise<ListBody> {
    const res = await server.inject({ method: "GET", url: `/opportunities${query}`, headers: headers() });
    expect(res.statusCode).toBe(200);
    return JSON.parse(res.body) as ListBody;
  }

  it("lists opportunities newest first", async () => {
    const body = await list();
    expect(body.data.map((row) => row.title)).toEqual([
      "Opportunity 4", "Opportunity 3", "Opportunity 2", "Opportunity 1",
    ]);
  });

  it("pages deterministically when rows share a created_at instant", async () => {
    // Same instant for every row: without the id tiebreak the sort is not a
    // total order and offset paging may repeat or skip rows.
    await pool.query("UPDATE opportunities SET created_at = '2026-09-10T10:00:00.000Z' WHERE venue_id = $1", [VENUE]);

    const first = await list("?limit=2&offset=0");
    const second = await list("?limit=2&offset=2");
    expect(first.meta.total).toBe(4);
    const seen = [...first.data, ...second.data].map((row) => row.id);
    expect(seen).toHaveLength(4);
    expect(new Set(seen).size).toBe(4);
  });

  it("reports the unpaged total alongside the page", async () => {
    const page = await list("?limit=1");
    expect(page.data).toHaveLength(1);
    expect(page.meta.total).toBe(4);
    expect(page.meta.limit).toBe(1);
  });

  it("keeps the venue boundary on the list", async () => {
    const body = await list();
    expect(body.meta.total).toBe(4);
    expect(body.data.some((row) => row.title === "Other venue")).toBe(false);
  });

  it("orders an opportunity's follow-ups and proposals newest first", async () => {
    for (let index = 1; index <= 3; index += 1) {
      await pool.query(
        "INSERT INTO follow_up_tasks (opportunity_id, title, status, created_at, updated_at) VALUES ($1, $2, 'open', $3, $3)",
        [opportunityId(1), `Task ${String(index)}`, `2026-09-0${String(index)}T12:00:00.000Z`],
      );
      await pool.query(
        `INSERT INTO proposals (venue_id, opportunity_id, title, status, current_version, created_at, updated_at)
         VALUES ($1, $2, $3, 'draft', 0, $4, $4)`,
        [VENUE, opportunityId(1), `Proposal ${String(index)}`, `2026-09-0${String(index)}T12:00:00.000Z`],
      );
    }

    const res = await server.inject({
      method: "GET", url: `/opportunities/${opportunityId(1)}`, headers: headers(),
    });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as DetailBody;
    expect(body.data.tasks.map((task) => task.title)).toEqual(["Task 3", "Task 2", "Task 1"]);
    expect(body.data.proposals.map((row) => row.title)).toEqual([
      "Proposal 3", "Proposal 2", "Proposal 1",
    ]);
  });

  it("keeps every follow-up still open, however many done since, and the newest hundred of those", async () => {
    await pool.query(
      `INSERT INTO follow_up_tasks (opportunity_id, title, status, created_at, updated_at)
       VALUES ($1, 'Call about the menu', 'open', '2026-01-05T12:00:00Z', '2026-01-05T12:00:00Z')`,
      [opportunityId(1)],
    );
    // A hundred and one since, all done: the oldest of them is the one left out.
    await pool.query(
      `INSERT INTO follow_up_tasks (opportunity_id, title, status, created_at, updated_at)
       SELECT $1, 'Done ' || n, 'done', timestamptz '2026-02-01T12:00:00Z' + n * interval '1 hour', now()
       FROM generate_series(1, 101) AS n`,
      [opportunityId(1)],
    );
    // Another deal's follow-up is never among them.
    await pool.query(
      "INSERT INTO follow_up_tasks (opportunity_id, title, status) VALUES ($1, 'Another deal', 'open')",
      [opportunityId(2)],
    );

    const res = await server.inject({ method: "GET", url: `/opportunities/${opportunityId(1)}`, headers: headers() });
    expect(res.statusCode).toBe(200);
    const titles = (JSON.parse(res.body) as DetailBody).data.tasks.map((task) => task.title);
    expect(titles).toHaveLength(101);
    expect(titles[0]).toBe("Done 101");
    expect(titles.at(-2)).toBe("Done 2");
    expect(titles.at(-1)).toBe("Call about the menu");
  });

  it("says who the deal is with, the room they asked for, and every move with who made it and why", async () => {
    const account = randomUUID();
    const contact = randomUUID();
    const room = randomUUID();
    const enquiry = randomUUID();
    await pool.query("INSERT INTO users (id, email, name, display_name, role) VALUES ($1, 'catherine@example.test', 'C Tait', 'Catherine Tait', 'staff')", [STAFF]);
    await pool.query("INSERT INTO client_accounts (id, venue_id, name, account_type) VALUES ($1, $2, 'Henderson Family', 'individual')", [account, VENUE]);
    await pool.query(
      "INSERT INTO contacts (id, venue_id, client_account_id, name, email, phone) VALUES ($1, $2, $3, 'Ailsa Henderson', 'ailsa@example.test', '0141 555 0100')",
      [contact, VENUE, account],
    );
    await pool.query("INSERT INTO spaces (id, venue_id, name, slug) VALUES ($1, $2, 'Grand Hall', 'grand-hall')", [room, VENUE]);
    await pool.query(
      "INSERT INTO enquiries (id, venue_id, space_id, name, email, state, room_chosen) VALUES ($1, $2, $3, 'Ailsa Henderson', 'ailsa@example.test', 'approved', true)",
      [enquiry, VENUE, room],
    );
    await pool.query("UPDATE opportunities SET primary_contact_id = $2, source_enquiry_id = $3 WHERE id = $1", [opportunityId(1), contact, enquiry]);
    await pool.query(
      `INSERT INTO opportunity_status_history (opportunity_id, from_stage, to_stage, changed_by, note, created_at)
       VALUES ($1, 'new', 'qualified', $2, 'Date and numbers confirmed', '2026-09-03T10:00:00Z'),
              ($1, 'qualified', 'proposal_drafting', NULL, NULL, '2026-09-04T10:00:00Z')`,
      [opportunityId(1), STAFF],
    );

    const detail = async (): Promise<{ contact: unknown; room: string | null; history: unknown[] }> => {
      const res = await server.inject({ method: "GET", url: `/opportunities/${opportunityId(1)}`, headers: headers() });
      expect(res.statusCode).toBe(200);
      return (JSON.parse(res.body) as { data: { contact: unknown; room: string | null; history: unknown[] } }).data;
    };
    const found = await detail();
    expect(found.contact).toEqual({
      id: contact, name: "Ailsa Henderson", email: "ailsa@example.test", phone: "0141 555 0100", accountName: "Henderson Family",
    });
    expect(found.room).toBe("Grand Hall");
    expect(found.history).toEqual([
      expect.objectContaining({ fromStage: "qualified", toStage: "proposal_drafting", note: null, changedByName: null }),
      expect.objectContaining({ fromStage: "new", toStage: "qualified", note: "Date and numbers confirmed", changedByName: "Catherine Tait" }),
    ]);

    // A room the guest never chose is not presented as theirs.
    await pool.query("UPDATE enquiries SET room_chosen = false WHERE id = $1", [enquiry]);
    expect((await detail()).room).toBeNull();
    // Nor is another venue's contact, whatever the deal points at.
    await pool.query("UPDATE contacts SET venue_id = $2 WHERE id = $1", [contact, OTHER_VENUE]);
    expect((await detail()).contact).toBeNull();
  });

  it("offers the deal's newest live quote, made for it or for one of its proposals, and no other", async () => {
    const proposal = randomUUID();
    await pool.query(
      "INSERT INTO proposals (id, venue_id, opportunity_id, title, status, current_version) VALUES ($1, $2, $3, 'Henderson wedding', 'draft', 1)",
      [proposal, VENUE, opportunityId(1)],
    );
    const quote = async (name: string, day: number, link: { deal?: string; proposal?: string }, status = "draft", venueId = VENUE, deleted = false): Promise<string> => {
      const { rows: [made] } = await pool.query<{ id: string }>(
        `INSERT INTO quotes (venue_id, opportunity_id, proposal_id, name, status, currency, subtotal_minor, total_minor, created_at, updated_at, deleted_at)
         VALUES ($1, $2, $3, $4, $5, 'GBP', $6, $6, $7, $7, $8) RETURNING id`,
        [venueId, link.deal ?? null, link.proposal ?? null, name, status, 1_000_000 + day, `2026-09-${String(day).padStart(2, "0")}T10:00:00.000Z`, deleted ? new Date() : null],
      );
      if (made === undefined) throw new Error("no quote");
      return made.id;
    };
    const carry = async (version: number, quoteId: string): Promise<void> => {
      await pool.query("INSERT INTO proposal_versions (proposal_id, version, payload) VALUES ($1, $2, $3)",
        [proposal, version, JSON.stringify({ quote: { quoteId } })]);
    };
    const latest = async (): Promise<{ name: string; totalMinor: number; currency: string; status: string } | null> => {
      const res = await server.inject({ method: "GET", url: `/opportunities/${opportunityId(1)}`, headers: headers() });
      expect(res.statusCode).toBe(200);
      return (JSON.parse(res.body) as { data: { latestQuote: { name: string; totalMinor: number; currency: string; status: string } | null } }).data.latestQuote;
    };

    expect(await latest()).toBeNull();
    await quote("First quote", 1, { deal: opportunityId(1) });
    expect(await latest()).toMatchObject({ name: "First quote", totalMinor: 1_000_001, currency: "GBP", status: "draft" });
    // A later one made for the deal's proposal alone is the latest, once a
    // version carries it: before that its save has not finished.
    const revised = await quote("Revised quote", 5, { proposal });
    expect(await latest()).toMatchObject({ name: "First quote" });
    await carry(1, revised);
    expect(await latest()).toMatchObject({ name: "Revised quote", totalMinor: 1_000_005 });
    // One left by a later save that never finished, linked to both, is not.
    await quote("Abandoned quote", 7, { deal: opportunityId(1), proposal });
    expect(await latest()).toMatchObject({ name: "Revised quote", totalMinor: 1_000_005 });
    // Replaced, declined, run out or deleted, another deal's, and another
    // venue's are all passed over, however new.
    await quote("Replaced", 6, { deal: opportunityId(1) }, "superseded");
    await quote("Declined", 7, { deal: opportunityId(1) }, "declined");
    await quote("Run out", 8, { deal: opportunityId(1) }, "expired");
    await quote("Deleted", 9, { deal: opportunityId(1) }, "draft", VENUE, true);
    await quote("Another deal", 10, { deal: opportunityId(2) });
    await quote("Elsewhere", 11, { deal: opportunityId(1) }, "draft", OTHER_VENUE);
    expect(await latest()).toMatchObject({ name: "Revised quote" });
    await quote("Accepted", 12, { deal: opportunityId(1) }, "accepted");
    expect(await latest()).toMatchObject({ name: "Accepted", status: "accepted" });
  });

  /** What the route asks of the pool while `work` runs: the clients it hands
   *  out (each query outside a transaction takes one), the queries sent, and
   *  the most of them waiting on an answer at once. Counting queries, not
   *  checkouts, keeps the measure off how fast the pool opens connections. */
  async function poolUse(work: () => Promise<void>): Promise<{ readonly acquired: number; readonly sent: number; readonly peak: number }> {
    let acquired = 0;
    let sent = 0;
    let outstanding = 0;
    let peak = 0;
    const acquire = (): void => { acquired += 1; };
    const original = pool.query.bind(pool) as (...args: unknown[]) => unknown;
    const counting = (...args: unknown[]): unknown => {
      sent += 1;
      outstanding += 1;
      peak = Math.max(peak, outstanding);
      const answer = original(...args);
      if (answer instanceof Promise) return answer.finally(() => { outstanding -= 1; });
      outstanding -= 1;
      return answer;
    };
    pool.on("acquire", acquire);
    pool.query = counting as typeof pool.query;
    try {
      await work();
    } finally {
      // The pool's own query is its class's; the counting one was this
      // pool's alone.
      Reflect.deleteProperty(pool, "query");
      pool.off("acquire", acquire);
    }
    return { acquired, sent, peak };
  }

  it("keeps a long-running deal's newest notes, answered oldest first", async () => {
    await pool.query(
      `INSERT INTO activities (opportunity_id, type, body, created_at)
       SELECT $1, 'note', 'Note ' || n, '2026-09-01T00:00:00Z'::timestamptz + n * interval '1 minute' FROM generate_series(0, 104) AS n`,
      [opportunityId(1)],
    );
    const res = await server.inject({ method: "GET", url: `/opportunities/${opportunityId(1)}`, headers: headers() });
    expect(res.statusCode, res.body).toBe(200);
    const notes = (JSON.parse(res.body) as { data: { activities: { body: string }[] } }).data.activities.map((row) => row.body);
    expect(notes).toHaveLength(100);
    expect(notes[0]).toBe("Note 5");
    expect(notes.at(-1)).toBe("Note 104");
  });

  it("answers a deal's detail whole and in one shape, reading its parts at once and only after its venue is checked", async () => {
    const account = randomUUID();
    const contact = randomUUID();
    const room = randomUUID();
    const enquiry = randomUUID();
    const proposal = randomUUID();
    await pool.query("INSERT INTO users (id, email, name, display_name, role) VALUES ($1, 'catherine@example.test', 'C Tait', 'Catherine Tait', 'staff')", [STAFF]);
    await pool.query("INSERT INTO client_accounts (id, venue_id, name, account_type) VALUES ($1, $2, 'Henderson Family', 'individual')", [account, VENUE]);
    await pool.query(
      "INSERT INTO contacts (id, venue_id, client_account_id, name, email, phone) VALUES ($1, $2, $3, 'Ailsa Henderson', 'ailsa@example.test', '0141 555 0100')",
      [contact, VENUE, account],
    );
    await pool.query("INSERT INTO spaces (id, venue_id, name, slug) VALUES ($1, $2, 'Grand Hall', 'grand-hall')", [room, VENUE]);
    await pool.query(
      "INSERT INTO enquiries (id, venue_id, space_id, name, email, state, room_chosen) VALUES ($1, $2, $3, 'Ailsa Henderson', 'ailsa@example.test', 'approved', true)",
      [enquiry, VENUE, room],
    );
    await pool.query("UPDATE opportunities SET primary_contact_id = $2, source_enquiry_id = $3 WHERE id = $1", [opportunityId(1), contact, enquiry]);
    await pool.query(
      `INSERT INTO activities (opportunity_id, type, body, created_by, created_at)
       VALUES ($1, 'call', 'First call', $2, '2026-09-02T09:00:00Z'), ($1, 'note', 'Site visit booked', NULL, '2026-09-03T09:00:00Z')`,
      [opportunityId(1), STAFF],
    );
    await pool.query(
      `INSERT INTO follow_up_tasks (opportunity_id, title, status, created_at, updated_at)
       VALUES ($1, 'Send the menus', 'open', '2026-09-02T12:00:00Z', '2026-09-02T12:00:00Z'),
              ($1, 'Book the tasting', 'open', '2026-09-04T12:00:00Z', '2026-09-04T12:00:00Z')`,
      [opportunityId(1)],
    );
    await pool.query(
      "INSERT INTO proposals (id, venue_id, opportunity_id, title, status, current_version) VALUES ($1, $2, $3, 'Henderson wedding', 'draft', 1)",
      [proposal, VENUE, opportunityId(1)],
    );
    await pool.query(
      `INSERT INTO opportunity_status_history (opportunity_id, from_stage, to_stage, changed_by, note, created_at)
       VALUES ($1, 'new', 'qualified', $2, 'Date and numbers confirmed', '2026-09-03T10:00:00Z')`,
      [opportunityId(1), STAFF],
    );
    await pool.query(
      `INSERT INTO quotes (venue_id, proposal_id, name, status, currency, subtotal_minor, total_minor, created_at, updated_at)
       VALUES ($1, $2, 'Wedding quote', 'issued', 'GBP', 1840000, 1840000, '2026-09-05T10:00:00Z', '2026-09-05T10:00:00Z')`,
      [VENUE, proposal],
    );

    let res: LightMyRequestResponse | undefined;
    const use = await poolUse(async () => {
      res = await server.inject({ method: "GET", url: `/opportunities/${opportunityId(1)}`, headers: headers() });
    });
    expect(res?.statusCode).toBe(200);
    const data = (JSON.parse(res?.body ?? "{}") as { data: Record<string, unknown> }).data;
    expect(Object.keys(data)).toEqual(["opportunity", "activities", "tasks", "proposals", "history", "contact", "room", "latestQuote"]);
    expect(data["opportunity"]).toMatchObject({ id: opportunityId(1), venueId: VENUE, title: "Opportunity 1", primaryContactId: contact, sourceEnquiryId: enquiry });
    // Activities oldest first; follow-ups and proposals newest first.
    expect((data["activities"] as { body: string; type: string }[]).map((row) => `${row.type}: ${row.body}`))
      .toEqual(["call: First call", "note: Site visit booked"]);
    expect((data["tasks"] as { title: string }[]).map((row) => row.title)).toEqual(["Book the tasting", "Send the menus"]);
    expect((data["proposals"] as { id: string }[]).map((row) => row.id)).toEqual([proposal]);
    expect(data["history"]).toEqual([expect.objectContaining({
      fromStage: "new", toStage: "qualified", note: "Date and numbers confirmed", changedByName: "Catherine Tait", createdAt: "2026-09-03T10:00:00.000Z",
    })]);
    expect(data["contact"]).toEqual({
      id: contact, name: "Ailsa Henderson", email: "ailsa@example.test", phone: "0141 555 0100", accountName: "Henderson Family",
    });
    expect(data["room"]).toBe("Grand Hall");
    expect(data["latestQuote"]).toEqual({
      id: expect.any(String) as unknown, name: "Wedding quote", status: "issued", currency: "GBP", totalMinor: 1_840_000, createdAt: "2026-09-05T10:00:00.000Z",
      vatBasis: null, vatMinor: null, vatUnstated: false,
    });
    // The deal itself, then its seven parts, all asked for at once.
    expect(use.acquired).toBe(8);
    expect(use.sent).toBe(8);
    expect(use.peak).toBe(7);

    // Another venue's deal is refused, and nothing of it is read past the
    // deal's own row; a deleted one is not found.
    let refused: LightMyRequestResponse | undefined;
    const refusal = await poolUse(async () => {
      refused = await server.inject({ method: "GET", url: `/opportunities/${opportunityId(90)}`, headers: headers() });
    });
    expect(refused?.statusCode).toBe(403);
    expect(JSON.parse(refused?.body ?? "{}")).toEqual({ error: "Insufficient permissions", code: "FORBIDDEN" });
    expect(refusal.acquired).toBe(1);
    expect(refusal.sent).toBe(1);
    await pool.query("UPDATE opportunities SET deleted_at = now() WHERE id = $1", [opportunityId(2)]);
    const gone = await server.inject({ method: "GET", url: `/opportunities/${opportunityId(2)}`, headers: headers() });
    expect(gone.statusCode).toBe(404);
  });

  it("says of a deal's latest quote what of it is VAT, and that it is not stated only where the venue is registered", async () => {
    await pool.query("TRUNCATE venue_billing_details");
    await pool.query("INSERT INTO users (id, email, name, role) VALUES ($1, 'catherine@example.test', 'Catherine Tait', 'staff')", [STAFF]);
    await pool.query("INSERT INTO quotes (venue_id, opportunity_id, name, status, currency, subtotal_minor, total_minor) VALUES ($1, $2, 'Gala quote', 'draft', 'GBP', 133000, 133000)", [VENUE, opportunityId(1)]);
    const latest = async (): Promise<unknown> => {
      const { statusCode, body } = await server.inject({ method: "GET", url: `/opportunities/${opportunityId(1)}`, headers: headers() });
      expect(statusCode).toBe(200);
      return (JSON.parse(body) as { data: { latestQuote: unknown } }).data.latestQuote;
    };
    const unsaid = { totalMinor: 133_000, vatBasis: null, vatMinor: null };
    expect(await latest()).toMatchObject({ ...unsaid, vatUnstated: false });
    await pool.query("INSERT INTO venue_billing_details (venue_id, vat_basis) VALUES ($1, 'not_registered')", [VENUE]);
    expect(await latest()).toMatchObject({ ...unsaid, vatUnstated: false });
    for (const basis of ["included", "added"]) {
      await pool.query("UPDATE venue_billing_details SET vat_basis = $2, vat_number = 'GB123456789', usual_vat_treatment = 'standard' WHERE venue_id = $1", [VENUE, basis]);
      expect(await latest()).toMatchObject({ ...unsaid, vatUnstated: true });
    }
    // From while the venue was not registered: that says nothing of VAT either.
    await pool.query("UPDATE quotes SET vat_basis = 'not_registered', vat_minor = 0");
    expect(await latest()).toMatchObject({ totalMinor: 133_000, vatBasis: "not_registered", vatUnstated: true });
    await pool.query("UPDATE quotes SET vat_basis = NULL, vat_minor = NULL");
    // Another venue's answer says nothing here.
    await pool.query("UPDATE venue_billing_details SET venue_id = $1", [OTHER_VENUE]);
    expect(await latest()).toMatchObject({ ...unsaid, vatUnstated: false });
    await pool.query("UPDATE quotes SET vat_basis = 'added', vat_minor = 17600, total_minor = 150600");
    expect(await latest()).toMatchObject({ totalMinor: 150_600, vatBasis: "added", vatMinor: 17_600, vatUnstated: false });
  });

  it("closes a deal as won or lost only with the reason it was", async () => {
    await pool.query("INSERT INTO users (id, email, name, role) VALUES ($1, 'catherine@example.test', 'Catherine Tait', 'staff')", [STAFF]);
    await pool.query("UPDATE opportunities SET stage = 'proposal_sent' WHERE id = $1", [opportunityId(1)]);
    const move = (id: string, body: Record<string, unknown>): Promise<LightMyRequestResponse> =>
      server.inject({ method: "PATCH", url: `/opportunities/${id}`, headers: headers(), payload: body });

    for (const body of [{ stage: "won" }, { stage: "won", note: "   " }, { stage: "lost", note: "" }]) {
      const refused = await move(body.stage === "won" ? opportunityId(1) : opportunityId(2), body);
      expect(refused.statusCode, JSON.stringify(body)).toBe(422);
      expect((JSON.parse(refused.body) as { code: string }).code).toBe("REASON_REQUIRED");
    }
    const unchanged = await pool.query<{ stage: string }>("SELECT stage FROM opportunities WHERE id = ANY($1) ORDER BY id", [[opportunityId(1), opportunityId(2)]]);
    expect(unchanged.rows.map((row) => row.stage)).toEqual(["proposal_sent", "qualified"]);

    const won = await move(opportunityId(1), { stage: "won", note: "Accepted the proposal for 5 June" });
    expect(won.statusCode).toBe(200);
    const lost = await move(opportunityId(2), { stage: "lost", note: "Chose another venue" });
    expect(lost.statusCode).toBe(200);
    const history = await pool.query<{ to_stage: string; note: string }>(
      "SELECT to_stage, note FROM opportunity_status_history WHERE opportunity_id = ANY($1) ORDER BY to_stage", [[opportunityId(1), opportunityId(2)]],
    );
    expect(history.rows).toEqual([
      { to_stage: "lost", note: "Chose another venue" },
      { to_stage: "won", note: "Accepted the proposal for 5 June" },
    ]);
    // Other moves still need no reason.
    expect((await move(opportunityId(3), { stage: "proposal_drafting" })).statusCode).toBe(200);
  });

  it("serves a venue's own admin, who used to be 403'd on their own opportunities", async () => {
    const res = await server.inject({ method: "GET", url: "/opportunities", headers: headers("admin") });
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body) as ListBody;
    expect(body.meta.total).toBe(4);
  });

  // Deals are in pounds. A migrated database refuses any other currency
  // itself (opportunities_currency_check); the routes refuse it first, with
  // the reason, so nobody meets a server error, and nothing is written.
  it("refuses a deal in another currency with the reason, new or changed, and writes nothing", async () => {
    const poundsOnly = { path: ["currency"], message: "Deals are in pounds (GBP). No other currency can be saved." };
    const created = await server.inject({
      method: "POST", url: "/opportunities", headers: headers(), payload: { venueId: VENUE, title: "Euro wedding", currency: "EUR" },
    });
    expect(created.statusCode, created.body).toBe(400);
    expect(created.json<{ details: readonly unknown[] }>().details).toEqual([expect.objectContaining(poundsOnly)]);
    expect((await pool.query("SELECT 1 FROM opportunities WHERE title = 'Euro wedding'")).rowCount).toBe(0);

    const deal = () => pool.query("SELECT * FROM opportunities WHERE id = $1", [opportunityId(1)]);
    const before = (await deal()).rows;
    const changed = await change({ currency: "EUR", estimatedValueMinor: 250_000 });
    expect(changed.statusCode, changed.body).toBe(400);
    expect(changed.json<{ details: readonly unknown[] }>().details).toEqual([expect.objectContaining(poundsOnly)]);
    expect((await deal()).rows).toEqual(before);
  });

  // A next step holds 500 characters and a follow-up's title 200, so a long
  // one used to end in a server error with neither the deal nor its follow-up.
  it("makes a deal and its first follow-up from any next step the deal may hold, and the stage's own from a blank one", async () => {
    const make = async (title: string, nextAction: string): Promise<{ next_action: string; title: string }> => {
      const made = await server.inject({ method: "POST", url: "/opportunities", headers: headers(), payload: { venueId: VENUE, title, nextAction } });
      expect(made.statusCode, made.body).toBe(201);
      const kept = (await pool.query<{ next_action: string; title: string }>(
        "SELECT o.next_action, f.title FROM opportunities o JOIN follow_up_tasks f ON f.opportunity_id = o.id WHERE o.title = $1", [title])).rows;
      expect(kept).toHaveLength(1);
      return kept[0] ?? { next_action: "", title: "" };
    };
    const long = "Ring Elaine about the ceilidh band ".repeat(20).slice(0, 499).trimEnd() + ".";
    expect(long.length).toBeGreaterThan(480);
    const deal = await make("A long next step", long);
    expect(deal.next_action).toBe(long);
    expect(deal.title.length).toBeLessThanOrEqual(200);
    expect(deal.title.endsWith("…")).toBe(true);
    expect(long.startsWith(deal.title.slice(0, -1))).toBe(true);

    const own = nextActionForStage("new");
    expect(await make("A blank next step", "   ")).toEqual({ next_action: own, title: own });
    expect(await make("A short next step", "Ring Elaine on Monday")).toEqual({ next_action: "Ring Elaine on Monday", title: "Ring Elaine on Monday" });
  });

  // A page picks a new deal's id once for each form. A press nobody answered is
  // pressed again, and must not leave two deals for one party.
  describe("a new deal asked for again by its own id", () => {
    const CHOSEN = "0a0a0a0a-1111-4111-8111-00000000000a";
    interface Made { readonly data: { readonly opportunity: { readonly id: string; readonly title: string; readonly estimatedValueMinor: number }; readonly task: { readonly id: string } | null; readonly alreadyOpened: boolean } }
    const open = (payload: Record<string, unknown> = {}, as = headers()) =>
      server.inject({ method: "POST", url: "/opportunities", headers: as, payload: { id: CHOSEN, venueId: VENUE, title: "Winter dinner", estimatedValueMinor: 1_840_000, ...payload } });
    async function rowsOf(): Promise<{ deals: number; tasks: number; history: number; events: number }> {
      const { rows } = await pool.query<{ deals: number; tasks: number; history: number; events: number }>(
        `SELECT (SELECT count(*)::int FROM opportunities WHERE title LIKE 'Winter dinner%') AS deals,
                (SELECT count(*)::int FROM follow_up_tasks WHERE opportunity_id = $1) AS tasks,
                (SELECT count(*)::int FROM opportunity_status_history WHERE opportunity_id = $1) AS history,
                (SELECT count(*)::int FROM events) AS events`, [CHOSEN]);
      const [row] = rows;
      if (row === undefined) throw new Error("no counts");
      return row;
    }

    it("answers with the deal the first press made, as a colleague has left it since, and makes nothing more", async () => {
      const first = await open();
      expect(first.statusCode, first.body).toBe(201);
      expect(first.json<Made>().data).toMatchObject({ opportunity: { id: CHOSEN }, alreadyOpened: false });
      const made = await rowsOf();
      expect(made).toMatchObject({ deals: 1, tasks: 1, history: 1 });
      await pool.query("UPDATE opportunities SET estimated_value_minor = 1900000 WHERE id = $1", [CHOSEN]);
      await pool.query("INSERT INTO follow_up_tasks (opportunity_id, title, status, created_at) VALUES ($1, 'A colleague''s', 'open', now() + interval '1 hour')", [CHOSEN]);

      const again = await open({ title: "Winter dinner, revised" });
      expect(again.statusCode, again.body).toBe(200);
      expect(again.json<Made>().data).toMatchObject({
        opportunity: { id: CHOSEN, title: "Winter dinner", estimatedValueMinor: 1_900_000 }, task: { id: first.json<Made>().data.task?.id }, alreadyOpened: true,
      });
      expect(await rowsOf()).toEqual({ ...made, tasks: 2 });
    });

    // The person is looked at when a deal is made, and no longer once it stands:
    // a refusal here would say that nothing was made, of a deal in the pipeline.
    it("answers with the deal when the person it was made for has been put together with another since", async () => {
      const [person, kept] = ["0c0c0c0c-1111-4111-8111-000000000001", "0c0c0c0c-1111-4111-8111-000000000002"];
      await pool.query("INSERT INTO contacts (id, venue_id, name) VALUES ($1, $3, 'A. Reid'), ($2, $3, 'Ann Reid')", [person, kept, VENUE]);
      const first = await open({ primaryContactId: person });
      expect(first.statusCode, first.body).toBe(201);
      await pool.query("UPDATE contacts SET merged_into_id = $2, deleted_at = now() WHERE id = $1", [person, kept]);
      await pool.query("UPDATE opportunities SET primary_contact_id = $2 WHERE id = $1", [CHOSEN, kept]);
      const made = await rowsOf();

      const again = await open({ primaryContactId: person });
      expect(again.statusCode, again.body).toBe(200);
      expect(again.json<Made>().data).toMatchObject({ opportunity: { id: CHOSEN, primaryContactId: kept }, alreadyOpened: true });
      expect(await rowsOf()).toEqual(made);
      // Under an id of its own the same form is a new deal, and is refused.
      expect((await open({ id: undefined, primaryContactId: person })).statusCode).toBe(409);
    });

    it("makes one deal of two presses that arrive at once, and answers both with it", async () => {
      const colleague = await pool.connect();
      let answers: Awaited<ReturnType<typeof open>>[];
      try {
        // Neither press can write a deal yet, so both look for the id and find none.
        await colleague.query("BEGIN");
        await colleague.query("LOCK TABLE opportunities IN SHARE MODE");
        const both = [open(), open()];
        await waitingForLock(2);
        await colleague.query("COMMIT");
        answers = await Promise.all(both);
      } finally {
        colleague.release();
      }
      expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 201]);
      expect(answers.map((answer) => answer.json<Made>().data.opportunity.id)).toEqual([CHOSEN, CHOSEN]);
      expect(await rowsOf()).toMatchObject({ deals: 1, tasks: 1, history: 1 });
    });

    it("tells nothing of another venue's deal, or of one since removed, and makes nothing", async () => {
      const others = await open({ id: opportunityId(90) });
      expect(others.statusCode).toBe(409);
      expect(others.json<{ code: string }>().code).toBe("OPPORTUNITY_ID_TAKEN");
      expect(others.body).not.toContain("Other venue");
      await pool.query("UPDATE opportunities SET deleted_at = now() WHERE id = $1", [opportunityId(1)]);
      expect((await open({ id: opportunityId(1) })).statusCode).toBe(409);
      expect(await rowsOf()).toMatchObject({ deals: 0 });
      expect((await open({}, headers("hallkeeper"))).statusCode).toBe(403);
    });

    it("still makes a deal of every press that names no id, as a page from before this sends them", async () => {
      for (const presses of [1, 2]) {
        const made = await open({ id: undefined });
        expect(made.statusCode, made.body).toBe(201);
        expect(await rowsOf()).toMatchObject({ deals: presses });
      }
      expect((await open({ id: "not-an-id" })).statusCode).toBe(400);
    });
  });

  it("refuses a date the calendar does not have, new or changed, before the database meets it", async () => {
    const made = await server.inject({ method: "POST", url: "/opportunities", headers: headers(),
      payload: { venueId: VENUE, title: "A day that is not", preferredDate: "2027-02-30" } });
    expect(made.statusCode, made.body).toBe(400);
    expect((await pool.query("SELECT 1 FROM opportunities WHERE title = 'A day that is not'")).rowCount).toBe(0);
    const changed = await change({ preferredDate: "2027-02-29" });
    expect(changed.statusCode, changed.body).toBe(400);
    expect((await change({ preferredDate: "2028-02-29" })).statusCode).toBe(200);
  });

  it("rejects a role the commercial API does not serve", async () => {
    const res = await server.inject({ method: "GET", url: "/opportunities", headers: headers("planner", null) });
    expect(res.statusCode).toBe(403);
    const hallkeeper = await server.inject({ method: "GET", url: "/opportunities", headers: headers("hallkeeper") });
    expect(hallkeeper.statusCode).toBe(403);
  });

  // -------------------------------------------------------------------------
  // A colleague's next step and value are kept: a change says what the person
  // saw of the fields it changes, and is refused, naming them, with the deal
  // as it stands, when someone else has changed one of them since.
  // -------------------------------------------------------------------------

  interface ChangedSinceSeenBody {
    readonly code: string;
    readonly error: string;
    readonly details: {
      readonly fields: readonly string[];
      readonly opportunity: { readonly nextAction: string; readonly nextActionDueAt: string | null; readonly estimatedValueMinor: number };
    };
  }

  function change(payload: Record<string, unknown>, id = opportunityId(1)): Promise<LightMyRequestResponse> {
    return server.inject({ method: "PATCH", url: `/opportunities/${id}`, headers: headers(), payload });
  }

  async function stored(id = opportunityId(1)): Promise<{ next_action: string; next_action_due_at: Date | null; estimated_value_minor: number }> {
    const result = await pool.query<{ next_action: string; next_action_due_at: Date | null; estimated_value_minor: number }>(
      "SELECT next_action, next_action_due_at, estimated_value_minor FROM opportunities WHERE id = $1", [id],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("the deal is gone");
    return row;
  }

  /** Waits until so many requests of this suite are waiting for a lock. */
  async function waitingForLock(least = 1): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const waiting = await pool.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [fixtureSchema],
      );
      if ((waiting.rows[0]?.count ?? 0) >= least) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error("the change never waited for the deal's lock");
  }

  const SEEN_STEP = { nextAction: "Follow up" };
  const COLLEAGUE = { nextAction: "Send the menus by Friday", nextActionDueAt: "2026-10-09T12:00:00.000Z" };

  it("keeps a colleague's next step and its date when a save made on the step as it was arrives after it, in either order", async () => {
    for (const [first, second] of [["colleague", "person"], ["person", "colleague"]] as const) {
      await pool.query("UPDATE opportunities SET next_action = 'Follow up', next_action_due_at = NULL WHERE id = $1", [opportunityId(1)]);
      const bodies = {
        colleague: { ...COLLEAGUE, seen: { nextAction: "Follow up", nextActionDueAt: null } },
        person: { nextAction: "Ask for final numbers", seen: SEEN_STEP },
      };
      const landed = await change(bodies[first]);
      expect(landed.statusCode, first).toBe(200);
      const refused = await change(bodies[second]);
      expect(refused.statusCode, `${second} after ${first}`).toBe(409);
      const body = refused.json<ChangedSinceSeenBody>();
      expect(body.code).toBe("OPPORTUNITY_CHANGED_SINCE_SEEN");
      expect(body.error).toBe("This deal was changed elsewhere after it was opened here, so nothing was saved.");
      expect(body.details.fields).toEqual(["nextAction"]);
      const now = await stored();
      expect(body.details.opportunity.nextAction).toBe(now.next_action);
      if (first === "colleague") {
        expect(now.next_action).toBe(COLLEAGUE.nextAction);
        expect(now.next_action_due_at?.toISOString()).toBe(COLLEAGUE.nextActionDueAt);
        expect(body.details.opportunity.nextActionDueAt).toBe(COLLEAGUE.nextActionDueAt);
      } else {
        expect(now.next_action).toBe("Ask for final numbers");
        expect(now.next_action_due_at).toBeNull();
      }
    }
  });

  it("keeps a colleague's value when a value saved on the figure as it was arrives after it, in either order", async () => {
    for (const [first, second] of [[1_840_000, 1_500_000], [1_500_000, 1_840_000]] as const) {
      await pool.query("UPDATE opportunities SET estimated_value_minor = 100000 WHERE id = $1", [opportunityId(1)]);
      expect((await change({ estimatedValueMinor: first, seen: { estimatedValueMinor: 100_000 } })).statusCode).toBe(200);
      const refused = await change({ estimatedValueMinor: second, seen: { estimatedValueMinor: 100_000 } });
      expect(refused.statusCode).toBe(409);
      const body = refused.json<ChangedSinceSeenBody>();
      expect(body.details.fields).toEqual(["estimatedValueMinor"]);
      expect(body.details.opportunity.estimatedValueMinor).toBe(first);
      expect((await stored()).estimated_value_minor).toBe(first);
    }
  });

  it("saves two people's changes to two different fields, and a colleague's change to the same words", async () => {
    expect((await change({ estimatedValueMinor: 1_840_000, seen: { estimatedValueMinor: 100_000 } })).statusCode).toBe(200);
    expect((await change({ nextAction: "Ask for final numbers", seen: SEEN_STEP })).statusCode).toBe(200);
    // Saved elsewhere as the very words this change sets: nothing is lost.
    expect((await change({ nextAction: "Ask for final numbers", seen: SEEN_STEP })).statusCode).toBe(200);
    const now = await stored();
    expect(now.estimated_value_minor).toBe(1_840_000);
    expect(now.next_action).toBe("Ask for final numbers");
  });

  it("judges a save under the deal's lock, so a colleague's step that lands while it waits is kept", async () => {
    const colleague = await pool.connect();
    try {
      await colleague.query("BEGIN");
      await colleague.query("SELECT 1 FROM opportunities WHERE id = $1 FOR UPDATE", [opportunityId(1)]);
      const waiting = change({ nextAction: "Ask for final numbers", seen: SEEN_STEP });
      await waitingForLock();
      await colleague.query("UPDATE opportunities SET next_action = $2, next_action_due_at = $3, updated_at = now() WHERE id = $1",
        [opportunityId(1), COLLEAGUE.nextAction, COLLEAGUE.nextActionDueAt]);
      await colleague.query("COMMIT");
      const refused = await waiting;
      expect(refused.statusCode).toBe(409);
      expect(refused.json<ChangedSinceSeenBody>().details.opportunity.nextAction).toBe(COLLEAGUE.nextAction);
    } finally {
      colleague.release();
    }
    expect((await stored()).next_action).toBe(COLLEAGUE.nextAction);
  });

  it("lets exactly one of two saves made at once on the same step through, and keeps it", async () => {
    const [one, two] = await Promise.all([
      change({ nextAction: "Call the client", seen: SEEN_STEP }),
      change({ nextAction: "Email the client", seen: SEEN_STEP }),
    ]);
    const codes = [one.statusCode, two.statusCode].sort();
    expect(codes).toEqual([200, 409]);
    const winner = one.statusCode === 200 ? "Call the client" : "Email the client";
    expect((await stored()).next_action).toBe(winner);
  });

  it("saves a change from a page that says nothing of what it saw, as before, and refuses one that names other fields", async () => {
    await pool.query("UPDATE opportunities SET next_action = $2 WHERE id = $1", [opportunityId(1), COLLEAGUE.nextAction]);
    expect((await change({ nextAction: "Ask for final numbers" })).statusCode).toBe(200);
    expect((await stored()).next_action).toBe("Ask for final numbers");
    expect((await change({ nextAction: "Call", seen: { estimatedValueMinor: 100_000 } })).statusCode).toBe(400);
  });

  // -------------------------------------------------------------------------
  // A move replaces the deal's next step with its stage's own and clears the
  // date unless it names them. A move therefore says what it saw of the step
  // and its date, and is refused, with the deal as it stands, when a colleague
  // changed either since: nothing of the move is written.
  // -------------------------------------------------------------------------

  const DUE = "2026-10-01T12:00:00.000Z";
  const SEEN_MOVE = { nextAction: "Follow up", nextActionDueAt: DUE };
  const WINNER = { competitorId: null, otherName: "TEST ONLY rival rooms", clientFigureMinor: null, clientFigureBasis: null };

  /** Every way the desk moves a deal: a step on, drafting a proposal (the move
   *  that goes with it), closing as won and as lost with who won, archiving. */
  const MOVES = [
    { kind: "a step to the next stage", from: "new", to: "qualified", payload: { stage: "qualified" } },
    { kind: "drafting a proposal", from: "qualified", to: "proposal_drafting", payload: { stage: "proposal_drafting", note: "Proposal draft created" } },
    { kind: "closing as won", from: "proposal_sent", to: "won", payload: { stage: "won", note: "Accepted the proposal" } },
    { kind: "closing as lost with who won", from: "proposal_sent", to: "lost", payload: { stage: "lost", note: "Chose another venue", lostTo: WINNER } },
    { kind: "archiving", from: "won", to: "archived", payload: { stage: "archived" } },
  ] as const;

  /** The deal as the person read it: at a stage, with its step and a date. */
  async function readAs(stage: string, id = opportunityId(1)): Promise<void> {
    await pool.query("TRUNCATE opportunity_status_history, competitor_losses");
    await pool.query(
      "UPDATE opportunities SET stage = $2, next_action = 'Follow up', next_action_due_at = $3, closed_at = NULL WHERE id = $1",
      [id, stage, DUE],
    );
  }

  /** What a move writes besides the step: the stage, its closing date, its line of history and who won. */
  async function moveWritten(id = opportunityId(1)): Promise<{ stage: string; closed: boolean; history: number; losses: number }> {
    const result = await pool.query<{ stage: string; closed: boolean; history: number; losses: number }>(
      `SELECT o.stage, o.closed_at IS NOT NULL AS closed,
              (SELECT count(*)::int FROM opportunity_status_history WHERE opportunity_id = o.id) AS history,
              (SELECT count(*)::int FROM competitor_losses WHERE opportunity_id = o.id) AS losses
         FROM opportunities o WHERE o.id = $1`, [id],
    );
    const row = result.rows[0];
    if (row === undefined) throw new Error("the deal is gone");
    return row;
  }

  /** Waits until this many requests of this suite are waiting for a row lock. */
  async function waitingForLocks(count: number): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      const waiting = await pool.query<{ count: number }>(
        "SELECT count(*)::int AS count FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [fixtureSchema],
      );
      if ((waiting.rows[0]?.count ?? 0) >= count) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error("the moves never waited for the deal's lock");
  }

  it("keeps a colleague's next step and its date when a move made on the step as it was arrives after it, whichever the move", async () => {
    for (const move of MOVES) {
      await readAs(move.from);
      const landed = await change({ ...COLLEAGUE, seen: SEEN_MOVE });
      expect(landed.statusCode, move.kind).toBe(200);

      const refused = await change({ ...move.payload, seen: SEEN_MOVE });

      expect(refused.statusCode, move.kind).toBe(409);
      const body = refused.json<ChangedSinceSeenBody>();
      expect(body.code, move.kind).toBe("OPPORTUNITY_CHANGED_SINCE_SEEN");
      expect(body.details.fields, move.kind).toEqual(["nextAction", "nextActionDueAt"]);
      expect(body.details.opportunity.nextAction, move.kind).toBe(COLLEAGUE.nextAction);
      const now = await stored();
      expect(now.next_action, move.kind).toBe(COLLEAGUE.nextAction);
      expect(now.next_action_due_at?.toISOString(), move.kind).toBe(COLLEAGUE.nextActionDueAt);
      // Nothing of the move was written: not its stage, closing date, history or who won.
      expect(await moveWritten(), move.kind).toEqual({ stage: move.from, closed: false, history: 0, losses: 0 });
    }
  });

  it("refuses a colleague's step saved on the step as it was once a move has replaced it", async () => {
    await readAs("new");
    const moved = await change({ stage: "qualified", seen: SEEN_MOVE });
    expect(moved.statusCode).toBe(200);
    const refused = await change({ ...COLLEAGUE, seen: SEEN_MOVE });
    expect(refused.statusCode).toBe(409);
    expect(refused.json<ChangedSinceSeenBody>().details.fields).toEqual(["nextAction", "nextActionDueAt"]);
    expect((await stored()).next_action).toBe(nextActionForStage("qualified"));
  });

  it("moves a deal as before when no colleague changed its step or date since: the stage's own step, no date, one line of history", async () => {
    for (const move of MOVES) {
      await readAs(move.from);

      const moved = await change({ ...move.payload, seen: SEEN_MOVE });

      expect(moved.statusCode, move.kind).toBe(200);
      const now = await stored();
      expect(now.next_action, move.kind).toBe(nextActionForStage(move.to));
      expect(now.next_action_due_at, move.kind).toBeNull();
      expect(await moveWritten(), move.kind).toEqual({
        stage: move.to, closed: move.to === "won" || move.to === "lost", history: 1, losses: move.to === "lost" ? 1 : 0,
      });
    }
  });

  it("judges a step and its date as one thing for a move, and lets a move through over what a colleague left as it would", async () => {
    // A date a colleague set alone is kept: the step beside it is the stage's own, but the date was theirs.
    await readAs("new");
    await pool.query("UPDATE opportunities SET next_action_due_at = NULL WHERE id = $1", [opportunityId(1)]);
    expect((await change({ nextActionDueAt: DUE, seen: { nextActionDueAt: null } })).statusCode).toBe(200);
    const refused = await change({ stage: "qualified", seen: { nextAction: "Follow up", nextActionDueAt: null } });
    expect(refused.statusCode).toBe(409);
    expect(refused.json<ChangedSinceSeenBody>().details.fields).toEqual(["nextActionDueAt"]);
    expect(await moveWritten()).toMatchObject({ stage: "new", history: 0 });
    expect((await stored()).next_action_due_at?.toISOString()).toBe(DUE);

    // A colleague who set the very step the stage brings has lost nothing to the move.
    await readAs("new");
    await pool.query("UPDATE opportunities SET next_action_due_at = NULL WHERE id = $1", [opportunityId(1)]);
    expect((await change({ nextAction: nextActionForStage("qualified"), seen: { nextAction: "Follow up" } })).statusCode).toBe(200);
    const sameStep = await change({ stage: "qualified", seen: { nextAction: "Follow up", nextActionDueAt: null } });
    expect(sameStep.statusCode, sameStep.body).toBe(200);
    expect((await stored()).next_action).toBe(nextActionForStage("qualified"));

    // A colleague who cleared the date the person saw has lost nothing either: the move clears it.
    await readAs("new");
    expect((await change({ nextActionDueAt: null, seen: { nextActionDueAt: DUE } })).statusCode).toBe(200);
    const cleared = await change({ stage: "qualified", seen: SEEN_MOVE });
    expect(cleared.statusCode, cleared.body).toBe(200);
    expect((await moveWritten()).stage).toBe("qualified");
  });

  it("judges a move under the deal's lock, so a colleague's step that lands while it waits is kept", async () => {
    await readAs("qualified");
    const colleague = await pool.connect();
    try {
      await colleague.query("BEGIN");
      await colleague.query("SELECT 1 FROM opportunities WHERE id = $1 FOR UPDATE", [opportunityId(1)]);
      const waiting = change({ stage: "proposal_drafting", seen: SEEN_MOVE });
      await waitingForLock();
      await colleague.query("UPDATE opportunities SET next_action = $2, next_action_due_at = $3, updated_at = now() WHERE id = $1",
        [opportunityId(1), COLLEAGUE.nextAction, COLLEAGUE.nextActionDueAt]);
      await colleague.query("COMMIT");
      const refused = await waiting;
      expect(refused.statusCode).toBe(409);
      expect(refused.json<ChangedSinceSeenBody>().code).toBe("OPPORTUNITY_CHANGED_SINCE_SEEN");
    } finally {
      // After the commit this only warns; a move that never waited leaves the colleague's lock to be let go here.
      await colleague.query("ROLLBACK");
      colleague.release();
    }
    expect((await stored()).next_action).toBe(COLLEAGUE.nextAction);
    expect(await moveWritten()).toMatchObject({ stage: "qualified", history: 0 });
  });

  it("lets exactly one of two moves made at once through, and refuses the other as a move the deal has left, not as a colleague's step", async () => {
    await readAs("proposal_sent");
    const holder = await pool.connect();
    let sent: Promise<LightMyRequestResponse[]> | undefined;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM opportunities WHERE id = $1 FOR UPDATE", [opportunityId(1)]);
      sent = Promise.all([
        change({ stage: "won", note: "Accepted the proposal", seen: SEEN_MOVE }),
        change({ stage: "lost", note: "Chose another venue", seen: SEEN_MOVE }),
      ]);
      await waitingForLocks(2);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    if (sent === undefined) throw new Error("the moves were never sent");
    const answers = await sent;
    expect(answers.map((answer) => answer.statusCode).sort()).toEqual([200, 409]);
    expect(answers.find((answer) => answer.statusCode === 409)?.json<{ code: string }>().code).toBe("OPPORTUNITY_STAGE_CHANGED");
    expect((await moveWritten()).history).toBe(1);
  });

  it("judges nothing of the step or date for a press on the stage the deal already has, which writes neither", async () => {
    await readAs("qualified");
    expect((await change({ ...COLLEAGUE, seen: SEEN_MOVE })).statusCode).toBe(200);

    const pressed = await change({ stage: "qualified", seen: SEEN_MOVE });

    expect(pressed.statusCode, pressed.body).toBe(200);
    const now = await stored();
    expect(now.next_action).toBe(COLLEAGUE.nextAction);
    expect(now.next_action_due_at?.toISOString()).toBe(COLLEAGUE.nextActionDueAt);
    expect(await moveWritten()).toMatchObject({ stage: "qualified", history: 0 });
  });

  it("moves a deal from a page that says nothing of what it saw as before, putting the stage's own step over a colleague's", async () => {
    await readAs("qualified");
    expect((await change({ ...COLLEAGUE, seen: SEEN_MOVE })).statusCode).toBe(200);

    const moved = await change({ stage: "proposal_drafting" });

    expect(moved.statusCode, moved.body).toBe(200);
    const now = await stored();
    expect(now.next_action).toBe(nextActionForStage("proposal_drafting"));
    expect(now.next_action_due_at).toBeNull();
  });

  // -------------------------------------------------------------------------
  // A deal closed already: a closing sent for the stage it has is saved only
  // when the reason on record is this same person's, in these words and with
  // this winner (their first press landed, its answer lost). Anyone else's
  // reason, or other words, is refused with the deal as it stands, never
  // called saved and thrown away.
  // -------------------------------------------------------------------------

  const COLLEAGUE_ID = "33333333-3333-4333-8333-333333333444";
  const FIGURE = { ...WINNER, clientFigureMinor: 900_000, clientFigureBasis: "fixed" };
  const asColleague = (venueId = VENUE): { authorization: string } => ({
    authorization: `Bearer ${JSON.stringify({ id: COLLEAGUE_ID, email: "colleague@example.test", role: "staff", platformRole: "none", venueId })}`,
  });

  function close(payload: Record<string, unknown>, as = headers()): Promise<LightMyRequestResponse> {
    return server.inject({ method: "PATCH", url: `/opportunities/${opportunityId(1)}`, headers: as, payload: { ...payload, seen: SEEN_MOVE } });
  }

  /** Every reason on the deal's record, with who gave it and who they said won. */
  async function reasons(): Promise<readonly { by: string; note: string | null; won: string | null }[]> {
    const result = await pool.query<{ by: string; note: string | null; won: string | null }>(
      `SELECT h.changed_by AS by, h.note, l.other_name AS won
         FROM opportunity_status_history h LEFT JOIN competitor_losses l ON l.status_history_id = h.id
        WHERE h.opportunity_id = $1 ORDER BY h.created_at, h.id`, [opportunityId(1)],
    );
    return result.rows;
  }

  it("answers a person's own closing sent again as saved, won or lost, with or without who won, and writes it once", async () => {
    for (const closing of [
      { stage: "won", note: "Accepted the proposal" },
      { stage: "lost", note: "Chose another venue" },
      { stage: "lost", note: "Chose another venue", lostTo: WINNER },
      { stage: "lost", note: "Chose another venue", lostTo: FIGURE },
    ]) {
      await readAs("proposal_sent");
      expect((await close(closing)).statusCode).toBe(200);
      const first = await pool.query("SELECT * FROM opportunities WHERE id = $1", [opportunityId(1)]);

      // Its answer was lost, so the page presses again; space around the words is not other words.
      const again = await close({ ...closing, note: ` ${closing.note}\n` });

      expect(again.statusCode, again.body).toBe(200);
      expect(again.json<{ data: { stage: string } }>().data.stage).toBe(closing.stage);
      expect(await reasons()).toEqual([{ by: STAFF, note: closing.note, won: "lostTo" in closing ? WINNER.otherName : null }]);
      expect((await pool.query("SELECT * FROM opportunities WHERE id = $1", [opportunityId(1)])).rows).toEqual(first.rows);
    }
  });

  it("keeps the client's figure in the pounds it is asked for in, whatever the deal itself is kept in", async () => {
    await readAs("proposal_sent");
    await pool.query("UPDATE opportunities SET currency = 'EUR' WHERE id = $1", [opportunityId(1)]);
    expect((await close({ stage: "lost", note: "Chose another venue", lostTo: FIGURE })).statusCode).toBe(200);
    const { rows } = await pool.query<{ currency: string; client_figure_minor: number }>(
      "SELECT currency, client_figure_minor FROM competitor_losses WHERE opportunity_id = $1", [opportunityId(1)]);
    expect(rows).toEqual([{ currency: "GBP", client_figure_minor: 900_000 }]);
  });

  it("still writes what else a closing sent again changes", async () => {
    await readAs("proposal_sent");
    const closing = { stage: "lost", note: "Chose another venue" };
    expect((await close(closing)).statusCode).toBe(200);
    const again = await change({ ...closing, estimatedValueMinor: 250_000, seen: { ...SEEN_MOVE, estimatedValueMinor: 100_000 } });
    expect(again.statusCode, again.body).toBe(200);
    expect((await stored()).estimated_value_minor).toBe(250_000);
    expect(await reasons()).toEqual([{ by: STAFF, note: closing.note, won: null }]);
  });

  it("refuses a colleague's closing of a deal closed already, with the deal as it stands, and keeps the first reason as the only one", async () => {
    for (const second of [
      { stage: "lost", note: "They wanted a later licence" },
      // The very same words are still another person's: nothing says they said them.
      { stage: "lost", note: "Chose another venue", lostTo: WINNER },
      { stage: "lost", note: "They wanted a later licence", lostTo: FIGURE },
    ]) {
      await readAs("proposal_sent");
      expect((await close({ stage: "lost", note: "Chose another venue", lostTo: WINNER })).statusCode).toBe(200);

      const refused = await close(second, asColleague());

      expect(refused.statusCode, refused.body).toBe(409);
      const body = refused.json<{ code: string; details: { opportunity: { id: string; stage: string } } }>();
      expect(body.code).toBe("OPPORTUNITY_STAGE_CHANGED");
      expect(body.details.opportunity).toMatchObject({ id: opportunityId(1), stage: "lost" });
      expect(await reasons()).toEqual([{ by: STAFF, note: "Chose another venue", won: WINNER.otherName }]);
    }
    // Another venue's person is told nothing of the deal.
    const stranger = await close({ stage: "lost", note: "They wanted a later licence" }, asColleague(OTHER_VENUE));
    expect(stranger.statusCode).toBe(403);
    expect(stranger.json<Record<string, unknown>>()).not.toHaveProperty("details");
  });

  it("refuses a person's own closing in other words, or with another winner, once the deal is closed", async () => {
    // Two venues the competitor watch knows: a loss to one of them carries its id and no name of its own.
    const watched = (await pool.query<{ id: string }>(
      `INSERT INTO competitor_venues (venue_id, name, tier, reason, review_due_on)
       SELECT $1, name, 'primary', 'TEST ONLY', '2027-01-01' FROM unnest(ARRAY['TEST ONLY first rival', 'TEST ONLY second rival']) AS name RETURNING id`, [VENUE],
    )).rows.map((row) => ({ ...WINNER, competitorId: row.id, otherName: null }));
    const [oneRival, anotherRival] = watched;
    const first = { stage: "lost", note: "Chose another venue", lostTo: WINNER };
    for (const [on, other, won] of [
      [first, { ...first, note: "Chose another venue, nearer home" }, WINNER.otherName],
      [first, { ...first, lostTo: { ...WINNER, otherName: "TEST ONLY other rooms" } }, WINNER.otherName],
      [first, { ...first, lostTo: FIGURE }, WINNER.otherName],
      [first, { stage: first.stage, note: first.note }, WINNER.otherName],
      [{ ...first, lostTo: FIGURE }, { ...first, lostTo: { ...FIGURE, clientFigureMinor: 910_000 } }, WINNER.otherName],
      [{ ...first, lostTo: oneRival }, { ...first, lostTo: anotherRival }, null],
    ] as const) {
      await readAs("proposal_sent");
      const closed = await close(on);
      expect(closed.statusCode, closed.body).toBe(200);
      const refused = await close(other);
      expect(refused.statusCode, JSON.stringify(other)).toBe(409);
      expect(refused.json<{ code: string }>().code).toBe("OPPORTUNITY_STAGE_CHANGED");
      expect(await reasons()).toEqual([{ by: STAFF, note: first.note, won }]);
    }
  });

  it("weighs a closing sent again against the newest reason on the record, not an older one of the same person's", async () => {
    await readAs("proposal_sent");
    const first = { stage: "lost", note: "Chose another venue" };
    expect((await close(first)).statusCode).toBe(200);
    // Opened again since, and closed by a colleague for a reason of their own.
    await pool.query("UPDATE opportunities SET stage = 'proposal_sent' WHERE id = $1", [opportunityId(1)]);
    expect((await change({ stage: "lost", note: "The date went", seen: { nextAction: nextActionForStage("lost"), nextActionDueAt: null } })).statusCode).toBe(200);
    await pool.query("UPDATE opportunity_status_history SET changed_by = $2 WHERE opportunity_id = $1 AND note = 'The date went'", [opportunityId(1), COLLEAGUE_ID]);

    expect((await close(first)).statusCode).toBe(409);
    expect(await reasons()).toHaveLength(2);
  });

  it("answers both of a person's two identical closings pressed at once as saved, with one reason on the record", async () => {
    await readAs("proposal_sent");
    const holder = await pool.connect();
    let sent: Promise<LightMyRequestResponse[]> | undefined;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM opportunities WHERE id = $1 FOR UPDATE", [opportunityId(1)]);
      const closing = { stage: "lost", note: "Chose another venue", lostTo: WINNER };
      sent = Promise.all([close(closing), close(closing)]);
      await waitingForLocks(2);
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    if (sent === undefined) throw new Error("the closings were never sent");
    expect((await sent).map((answer) => answer.statusCode)).toEqual([200, 200]);
    expect(await reasons()).toEqual([{ by: STAFF, note: "Chose another venue", won: WINNER.otherName }]);
  });

  it("answers a closing as before from a page that says nothing of what it saw, and a press that gives no reason", async () => {
    await readAs("proposal_sent");
    expect((await close({ stage: "lost", note: "Chose another venue" })).statusCode).toBe(200);

    const older = await change({ stage: "lost", note: "They wanted a later licence" });
    expect(older.statusCode, older.body).toBe(200);
    const olderWithWinner = await change({ stage: "lost", note: "They wanted a later licence", lostTo: WINNER });
    expect(olderWithWinner.statusCode).toBe(422);
    expect(olderWithWinner.json<{ code: string }>().code).toBe("LOST_TO_WITHOUT_LOSS");
    expect((await server.inject({
      method: "PATCH", url: `/opportunities/${opportunityId(1)}`, headers: asColleague(), payload: { stage: "lost", seen: SEEN_MOVE },
    })).statusCode).toBe(200);
    expect(await reasons()).toEqual([{ by: STAFF, note: "Chose another venue", won: null }]);
  });
});
