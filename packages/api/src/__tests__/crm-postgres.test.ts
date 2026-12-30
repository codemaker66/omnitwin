import Fastify, { type FastifyInstance, type LightMyRequestResponse } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { VENUE_ACCESS_ENQUIRY_TYPE, VENVIEWER_PRICING_ENQUIRY_TYPE, type EnquiryStatus } from "@omnitwin/types";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../db/client.js";
import * as schema from "../db/schema.js";
import { crmRoutes } from "../routes/crm.js";
import { ensureEnquiryPerson } from "../services/people-link.js";

// ---------------------------------------------------------------------------
// CRM pipeline on isolated PostgreSQL.
//
// Ordering and pagination are invisible to a mocked-database test by
// construction: `orderBy(updatedAt)` and `orderBy(desc(createdAt), desc(id))`
// both "work" against a mock. Only real rows in a real table show that the
// board was ordered oldest-first, that its stage counts came from a silently
// truncated 200-row window, and that its pipeline total was summed in the
// browser from whatever page happened to be loaded.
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
    throw new Error("CRM pipeline tests require their explicit isolated loopback database");
  }
}

const VENUE = "22222222-2222-4222-8222-222222222222";
const OTHER_VENUE = "22222222-2222-4222-8222-222222222999";
const STAFF = "33333333-3333-4333-8333-333333333333";

function opportunityId(suffix: number): string {
  return `aaaaaaaa-0000-4000-8000-0000000000${suffix.toString().padStart(2, "0")}`;
}

function headers(
  role: string,
  venueId: string | null = VENUE,
  platformRole: "none" | "admin" = "none",
): { authorization: string } {
  return {
    authorization: `Bearer ${JSON.stringify({
      id: STAFF, email: "fixture@example.test", role, platformRole, venueId,
    })}`,
  };
}

interface PipelineBody {
  readonly data: {
    readonly opportunities: readonly { readonly id: string; readonly title: string; readonly contactName?: string | null }[];
    readonly todayTasks: readonly { readonly id: string; readonly title: string }[];
    readonly stageCounts: Record<string, number>;
    readonly stageValues: Record<string, number>;
    readonly due: { readonly overdue: number; readonly today: number };
    readonly pipelineValueMinor: number;
    readonly currency: string;
    // Inside `data`, not beside it: the shared web client unwraps `data`
    // before any caller sees the envelope, so a sibling `meta` never reaches
    // the board — and the board is what needs these numbers.
    readonly page: {
      readonly total: number;
      readonly limit: number;
      readonly offset: number;
      readonly taskTotal: number;
      readonly taskLimit: number;
      readonly taskOffset: number;
    };
  };
}

describe.skipIf(testUrl === undefined)("CRM pipeline on isolated PostgreSQL", () => {
  let pool: Pool;
  let db: Database;
  let server: FastifyInstance;
  const fixtureSchema = `crm_pipeline_${randomUUID().replaceAll("-", "")}`;
  // Only the tables the routes under test read and write. `POST
  // /crm/from-enquiry` keeps its auth coverage in commercial-spine-routes.test.ts;
  // here it meets real concurrency.
  // The People Book's points and memberships, and users (whether the actor is
  // on the venue's commercial team decides who owns a new person), are what
  // create-from-enquiry reads and writes since T-665.
  const tables: PgTable[] = [
    schema.opportunities, schema.followUpTasks, schema.activities,
    schema.opportunityStatusHistory, schema.enquiries, schema.clientAccounts, schema.contacts,
    schema.contactPoints, schema.accountMemberships, schema.users,
    // A deal takes its event as it is made (services/event-links.ts): what of
    // the enquiry's own reaches an event is read (its held dates, deals and
    // proposals, its floor plan, and what its proposals with no event reach
    // through their deposit requests and agreements), and a new event is made
    // with its phases on the venue's clock, and linked. Before that, an older
    // open deal of the enquiry still waiting for the event is looked for, and
    // one with an open question of its own (event_link_reviews) is passed over.
    schema.venues, schema.bookings, schema.proposals, schema.events, schema.eventPhases,
    schema.eventConfigurationLinks, schema.proposalDepositRequests, schema.payments, schema.proposalContractVersions,
    schema.eventLinkReviews,
  ];

  beforeAll(async () => {
    pool = new Pool({
      connectionString: testUrl, application_name: fixtureSchema, max: 4,
      options: `-c search_path=${fixtureSchema}`,
    });
    await pool.query(`CREATE SCHEMA "${fixtureSchema}"`);
    // Columns derive from the real Drizzle schema; no production migration or
    // data is touched. Minimal defaults only, enough for the routes under test.
    for (const table of tables) {
      const config = getTableConfig(table);
      const columns = config.columns.map((column) => {
        let defaultSql = "";
        if (column.name === "id") defaultSql = " primary key default gen_random_uuid()";
        else if (column.name === "created_at" || column.name === "updated_at") defaultSql = " default now()";
        return `"${column.name}" ${column.getSQLType()}${defaultSql}`;
      });
      await pool.query(`CREATE TABLE "${config.name}" (${columns.join(", ")})`);
    }
    db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(crmRoutes, { db, prefix: "/crm" });
    await server.ready();
    // Schema creation from the Drizzle table config is slower than the
    // suite's 10s default hook budget on a cold Windows checkout.
  }, 120_000);

  beforeEach(async () => {
    await pool.query(`TRUNCATE opportunities, follow_up_tasks, activities, opportunity_status_history, enquiries, client_accounts, contacts, contact_points, account_memberships, users,
      venues, bookings, proposals, events, event_phases, event_configuration_links, proposal_deposit_requests, proposal_contract_versions,
      event_link_reviews`);
    // The venue's clock, as the real column's default gives it (a deal's new event is made on it).
    await pool.query("INSERT INTO venues (id, name, slug, timezone) VALUES ($1, 'Fixture venue', 'fixture-venue', 'Europe/London')", [VENUE]);
    // Five opportunities created on five consecutive days, inserted
    // oldest-first so a route that forgets to sort returns them in exactly
    // the wrong order and the assertions below fail loudly.
    for (let index = 1; index <= 5; index += 1) {
      await pool.query(
        `INSERT INTO opportunities (id, venue_id, title, stage, estimated_value_minor, currency, next_action, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, 'GBP', 'Follow up', $6, $6)`,
        [
          opportunityId(index), VENUE, `Opportunity ${String(index)}`,
          index === 5 ? "won" : "qualified",
          index * 100_000,
          `2026-09-0${String(index)}T10:00:00.000Z`,
        ],
      );
    }
    // A sixth in another venue proves the venue boundary still holds.
    await pool.query(
      `INSERT INTO opportunities (id, venue_id, title, stage, estimated_value_minor, currency, next_action, created_at, updated_at)
       VALUES ($1, $2, 'Other venue', 'qualified', 9000000, 'GBP', 'Follow up', now(), now())`,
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

  async function pipeline(query = ""): Promise<PipelineBody> {
    const res = await server.inject({ method: "GET", url: `/crm/pipeline${query}`, headers: headers("staff") });
    expect(res.statusCode).toBe(200);
    return JSON.parse(res.body) as PipelineBody;
  }

  it("makes one deal of an enquiry, however many presses reach it at once", async () => {
    const enquiryId = randomUUID();
    await pool.query(
      `INSERT INTO enquiries (id, venue_id, space_id, name, email, state, event_type, room_chosen)
       VALUES ($1, $2, $3, 'Elaine Fraser', 'elaine@example.test', 'approved', 'wedding', false)`,
      [enquiryId, VENUE, randomUUID()],
    );
    const press = (): Promise<LightMyRequestResponse> =>
      server.inject({ method: "POST", url: `/crm/from-enquiry/${enquiryId}`, headers: headers("staff") });
    const responses = await Promise.all([press(), press(), press()]);
    expect(responses.map((res) => res.statusCode).sort()).toEqual([200, 200, 201]);
    const ids = responses.map((res) => (JSON.parse(res.body) as { data: { opportunity: { id: string } } }).data.opportunity.id);
    expect(new Set(ids).size).toBe(1);
    for (const table of ["opportunities", "client_accounts", "contacts"]) {
      const { rows } = await pool.query<{ count: number }>(`SELECT count(*)::int AS count FROM ${table} WHERE source_enquiry_id = $1`, [enquiryId]);
      expect(rows[0]?.count, table).toBe(1);
    }
    // One event, made with the deal for the enquiry, and both linked to it.
    const { rows: linked } = await pool.query<{ deal_event: string | null; enquiry_event: string | null; events: number }>(
      `SELECT (SELECT event_id FROM opportunities WHERE source_enquiry_id = $1) AS deal_event,
              (SELECT event_id FROM enquiries WHERE id = $1) AS enquiry_event,
              (SELECT count(*)::int FROM events WHERE venue_id = $2) AS events`,
      [enquiryId, VENUE],
    );
    expect(linked[0]?.deal_event).toEqual(expect.any(String));
    expect(linked[0]).toEqual({ deal_event: linked[0]?.deal_event, enquiry_event: linked[0]?.deal_event, events: 1 });
    // A later press lands on the same deal.
    const again = await press();
    expect(again.statusCode).toBe(200);
    expect((JSON.parse(again.body) as { data: { created: boolean; opportunity: { id: string } } }).data).toMatchObject({ created: false, opportunity: { id: ids[0] } });
  });

  // -------------------------------------------------------------------------
  // The deal joins the person and household the venue already knows (T-665).
  // People are written by SQL as the People Book holds them: the record, its
  // email point and its primary membership, with the record's email and
  // account mirroring them.
  // -------------------------------------------------------------------------

  interface FromEnquiryBody {
    readonly data: {
      readonly created: boolean;
      readonly opportunity: { readonly id: string; readonly primaryContactId: string | null; readonly clientAccountId: string | null };
      readonly clientAccount: { readonly id: string; readonly name: string; readonly kind: string } | null;
      readonly contact: {
        readonly id: string;
        readonly email: string | null;
        readonly clientAccountId: string | null;
        readonly lastContactAt: string | null;
      } | null;
      readonly followUpTask: { readonly id: string } | null;
    };
  }

  /** A person at the venue, holding their email as a primary point. */
  async function person(input: { name: string; email: string; lastContactAt?: string }): Promise<string> {
    const id = randomUUID();
    await pool.query(
      "INSERT INTO contacts (id, venue_id, name, email, last_contact_at) VALUES ($1, $2, $3, $4, $5)",
      [id, VENUE, input.name, input.email, input.lastContactAt ?? null],
    );
    await pool.query(
      `INSERT INTO contact_points (venue_id, contact_id, kind, value, display_value, label, is_primary, created_at, updated_at)
       VALUES ($1, $2, 'email', lower($3), $3, 'other', true, now(), now())`,
      [VENUE, id, input.email],
    );
    return id;
  }

  /** A household the person belongs to, as their primary organisation. */
  async function household(name: string, member: string): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO client_accounts (id, venue_id, name, kind, account_type, primary_contact_id)
       VALUES ($1, $2, $3, 'household', 'event_client', $4)`,
      [id, VENUE, name, member],
    );
    await pool.query(
      `INSERT INTO account_memberships (venue_id, contact_id, client_account_id, is_primary, created_at, updated_at)
       VALUES ($1, $2, $3, true, now(), now())`,
      [VENUE, member, id],
    );
    await pool.query("UPDATE contacts SET client_account_id = $2 WHERE id = $1", [member, id]);
    return id;
  }

  /** An enquiry at the venue, linked to a person or not: approved, and for a
   *  wedding, unless the case says otherwise (a null type is stored as null). */
  async function enquiry(input: {
    name: string; email: string; contactId?: string; state?: EnquiryStatus; eventType?: string | null;
  }): Promise<string> {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO enquiries (id, venue_id, space_id, name, email, state, event_type, room_chosen, contact_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, false, $8)`,
      [
        id, VENUE, randomUUID(), input.name, input.email, input.state ?? "approved",
        input.eventType === undefined ? "wedding" : input.eventType, input.contactId ?? null,
      ],
    );
    return id;
  }

  function createFrom(enquiryId: string, as: { authorization: string } = headers("staff")): Promise<LightMyRequestResponse> {
    return server.inject({ method: "POST", url: `/crm/from-enquiry/${enquiryId}`, headers: as });
  }

  /** Every row of every table of this suite, by table name: the same before
   *  and after a press means that the press wrote nothing at all. */
  async function everything(): Promise<Record<string, unknown>> {
    const found: Record<string, unknown> = {};
    for (const table of tables) {
      const { name } = getTableConfig(table);
      const { rows } = await pool.query<{ rows: unknown }>(
        `SELECT coalesce(json_agg(row_to_json(t) ORDER BY t::text), '[]'::json) AS rows FROM "${name}" t`,
      );
      found[name] = rows[0]?.rows;
    }
    return found;
  }

  async function count(table: "contacts" | "client_accounts"): Promise<number> {
    const { rows } = await pool.query<{ count: number }>(`SELECT count(*)::int AS count FROM ${table}`);
    return rows[0]?.count ?? -1;
  }

  async function dealFor(enquiryId: string): Promise<{ primary_contact_id: string | null; client_account_id: string | null }> {
    const { rows } = await pool.query<{ primary_contact_id: string | null; client_account_id: string | null }>(
      "SELECT primary_contact_id, client_account_id FROM opportunities WHERE source_enquiry_id = $1",
      [enquiryId],
    );
    expect(rows).toHaveLength(1);
    const [deal] = rows;
    if (deal === undefined) throw new Error("no deal");
    return deal;
  }

  async function enquiryContact(enquiryId: string): Promise<string | null> {
    const { rows } = await pool.query<{ contact_id: string | null }>("SELECT contact_id FROM enquiries WHERE id = $1", [enquiryId]);
    return rows[0]?.contact_id ?? null;
  }

  it("reuses the enquiry's person and their household", async () => {
    const morag = await person({ name: "Morag Lindsay", email: "morag.lindsay@example.test" });
    const home = await household("The Lindsay household", morag);
    // She wrote from an address the book does not hold: the link finds her,
    // where her email alone would have made somebody new.
    const enquiryId = await enquiry({ name: "Morag Lindsay", email: "m.lindsay@work.example.test", contactId: morag });
    const before = { contacts: await count("contacts"), accounts: await count("client_accounts") };

    const res = await createFrom(enquiryId);
    expect(res.statusCode, res.body).toBe(201);
    const body = JSON.parse(res.body) as FromEnquiryBody;

    expect(await dealFor(enquiryId)).toEqual({ primary_contact_id: morag, client_account_id: home });
    expect({ contacts: await count("contacts"), accounts: await count("client_accounts") }).toEqual(before);
    // The response keeps its shape: the rows the deal used.
    expect(body.data.created).toBe(true);
    expect(body.data.opportunity).toMatchObject({ primaryContactId: morag, clientAccountId: home });
    expect(body.data.contact).toMatchObject({ id: morag, email: "morag.lindsay@example.test", clientAccountId: home });
    expect(body.data.clientAccount).toMatchObject({ id: home, name: "The Lindsay household", kind: "household" });
    expect(body.data.followUpTask).not.toBeNull();
    expect(await enquiryContact(enquiryId)).toBe(morag);
  });

  it("gives a person with no organisation a household named after them", async () => {
    // The presser is on the venue's commercial team, so what is made is theirs.
    await pool.query(
      "INSERT INTO users (id, email, name, role, platform_role, venue_id) VALUES ($1, 'staff.fixture@example.test', 'Staff Fixture', 'staff', 'none', $2)",
      [STAFF, VENUE],
    );
    const callum = await person({ name: "Callum Baird", email: "callum.baird@example.test" });
    const enquiryId = await enquiry({ name: "Callum Baird", email: "callum.baird@example.test", contactId: callum });
    const accountsBefore = await count("client_accounts");

    const res = await createFrom(enquiryId);
    expect(res.statusCode, res.body).toBe(201);
    const body = JSON.parse(res.body) as FromEnquiryBody;
    const deal = await dealFor(enquiryId);
    expect(deal.primary_contact_id).toBe(callum);
    expect(await count("client_accounts")).toBe(accountsBefore + 1);

    const { rows: accounts } = await pool.query(
      `SELECT name, kind, account_type, primary_contact_id, owner_user_id, created_by, source_enquiry_id
       FROM client_accounts WHERE id = $1`,
      [deal.client_account_id],
    );
    expect(accounts).toEqual([{
      name: "Callum Baird", kind: "household", account_type: "event_client", primary_contact_id: callum,
      owner_user_id: STAFF, created_by: STAFF, source_enquiry_id: enquiryId,
    }]);
    const { rows: memberships } = await pool.query(
      "SELECT client_account_id, is_primary FROM account_memberships WHERE contact_id = $1",
      [callum],
    );
    expect(memberships).toEqual([{ client_account_id: deal.client_account_id, is_primary: true }]);
    const { rows: mirror } = await pool.query("SELECT client_account_id, email, owner_user_id, role_label FROM contacts WHERE id = $1", [callum]);
    // A person already known keeps the owner and the label they had.
    expect(mirror).toEqual([{
      client_account_id: deal.client_account_id, email: "callum.baird@example.test", owner_user_id: null, role_label: null,
    }]);
    expect(body.data.contact).toMatchObject({ id: callum, clientAccountId: deal.client_account_id });
    expect(body.data.clientAccount).toMatchObject({ id: deal.client_account_id, name: "Callum Baird", kind: "household" });
  });

  it("finds the person by email when the enquiry has none", async () => {
    const iona = await person({ name: "Iona McLeod", email: "iona.mcleod@example.test" });
    const home = await household("The McLeod household", iona);
    // Typed with other capitals, as guests do.
    const enquiryId = await enquiry({ name: "Iona McLeod", email: "Iona.McLeod@Example.TEST" });
    const before = { contacts: await count("contacts"), accounts: await count("client_accounts") };

    const res = await createFrom(enquiryId);
    expect(res.statusCode, res.body).toBe(201);
    expect(await enquiryContact(enquiryId)).toBe(iona);
    expect(await dealFor(enquiryId)).toEqual({ primary_contact_id: iona, client_account_id: home });
    expect({ contacts: await count("contacts"), accounts: await count("client_accounts") }).toEqual(before);
    expect((JSON.parse(res.body) as FromEnquiryBody).data.contact?.id).toBe(iona);
  });

  // Review Focus 3: a couple sharing one email is the wedding norm. Choosing
  // one of them would be a guess, so the deal gets a person of its own.
  it("makes a new person for an email two people share", async () => {
    const fiona = await person({ name: "Fiona Cameron", email: "the.camerons@example.test" });
    const angus = await person({ name: "Angus Cameron", email: "the.camerons@example.test" });
    const enquiryId = await enquiry({ name: "Fiona Cameron", email: "the.camerons@example.test" });
    const before = await count("contacts");

    const res = await createFrom(enquiryId);
    expect(res.statusCode, res.body).toBe(201);
    expect(await count("contacts")).toBe(before + 1);
    const deal = await dealFor(enquiryId);
    const third = deal.primary_contact_id;
    expect(third).not.toBeNull();
    expect([fiona, angus]).not.toContain(third);
    expect(await enquiryContact(enquiryId)).toBe(third);

    const { rows: made } = await pool.query(
      "SELECT name, email, client_account_id, source_enquiry_id, role_label FROM contacts WHERE id = $1",
      [third],
    );
    // Labelled as Create opportunity has always labelled who it makes.
    expect(made).toEqual([{
      name: "Fiona Cameron", email: "the.camerons@example.test",
      client_account_id: deal.client_account_id, source_enquiry_id: enquiryId, role_label: "Primary event contact",
    }]);
    // Neither of the two was chosen, or touched.
    const { rows: couple } = await pool.query(
      "SELECT client_account_id, last_contact_at, role_label FROM contacts WHERE id = ANY($1::uuid[])",
      [[fiona, angus]],
    );
    expect(couple).toEqual([
      { client_account_id: null, last_contact_at: null, role_label: null },
      { client_account_id: null, last_contact_at: null, role_label: null },
    ]);
    expect((JSON.parse(res.body) as FromEnquiryBody).data.contact?.id).toBe(third);
  });

  it("brings the person's last contact forward", async () => {
    const elspeth = await person({ name: "Elspeth Gray", email: "elspeth.gray@example.test", lastContactAt: "2026-01-05T10:00:00Z" });
    await household("The Gray household", elspeth);
    const enquiryId = await enquiry({ name: "Elspeth Gray", email: "elspeth.gray@example.test", contactId: elspeth });
    // The database's own clock, compared in SQL to keep its microseconds.
    const { rows: [clock] } = await pool.query<{ at: string }>("SELECT clock_timestamp()::text AS at");
    if (clock === undefined) throw new Error("no clock");

    const res = await createFrom(enquiryId);
    expect(res.statusCode, res.body).toBe(201);
    const { rows } = await pool.query<{ forward: boolean }>(
      "SELECT last_contact_at >= $2::timestamptz AS forward FROM contacts WHERE id = $1",
      [elspeth, clock.at],
    );
    expect(rows).toEqual([{ forward: true }]);
    const shown = (JSON.parse(res.body) as FromEnquiryBody).data.contact?.lastContactAt ?? "";
    expect(new Date(shown).getTime()).toBeGreaterThan(new Date("2026-01-05T10:00:00Z").getTime());
  });

  it("joins the account an older deal gave someone, and brings their details into the book", async () => {
    // As create-from-enquiry left people before T-665: the email, phone and
    // account on the record alone, with no point and no membership.
    const ruaridh = randomUUID();
    const theirs = randomUUID();
    await pool.query(
      `INSERT INTO client_accounts (id, venue_id, name, kind, account_type, primary_contact_id)
       VALUES ($1, $2, 'Ruaridh Munro', 'household', 'event_client', $3)`,
      [theirs, VENUE, ruaridh],
    );
    await pool.query(
      `INSERT INTO contacts (id, venue_id, name, email, phone, client_account_id, role_label)
       VALUES ($1, $2, 'Ruaridh Munro', 'ruaridh.munro@example.test', '07700 900123', $3, 'Primary event contact')`,
      [ruaridh, VENUE, theirs],
    );
    const enquiryId = await enquiry({ name: "Ruaridh Munro", email: "ruaridh.munro@example.test", contactId: ruaridh });
    const before = { contacts: await count("contacts"), accounts: await count("client_accounts") };

    const res = await createFrom(enquiryId);
    expect(res.statusCode, res.body).toBe(201);
    expect(await dealFor(enquiryId)).toEqual({ primary_contact_id: ruaridh, client_account_id: theirs });
    expect({ contacts: await count("contacts"), accounts: await count("client_accounts") }).toEqual(before);

    const { rows: points } = await pool.query(
      "SELECT kind, display_value, is_primary FROM contact_points WHERE contact_id = $1 ORDER BY kind",
      [ruaridh],
    );
    expect(points).toEqual([
      { kind: "email", display_value: "ruaridh.munro@example.test", is_primary: true },
      { kind: "phone", display_value: "07700 900123", is_primary: true },
    ]);
    const { rows: memberships } = await pool.query(
      "SELECT client_account_id, role_label, is_primary FROM account_memberships WHERE contact_id = $1",
      [ruaridh],
    );
    expect(memberships).toEqual([{ client_account_id: theirs, role_label: "Primary event contact", is_primary: true }]);
    const { rows: mirror } = await pool.query("SELECT email, phone, client_account_id FROM contacts WHERE id = $1", [ruaridh]);
    expect(mirror).toEqual([{ email: "ruaridh.munro@example.test", phone: "07700 900123", client_account_id: theirs }]);
  });

  it("makes one person and one household when two enquiries from one new email are pressed at once", async () => {
    const first = await enquiry({ name: "Kirsty Robertson", email: "kirsty.robertson@example.test" });
    const second = await enquiry({ name: "Kirsty Robertson", email: "Kirsty.Robertson@example.test" });

    const responses = await Promise.all([createFrom(first), createFrom(second)]);
    expect(responses.map((res) => res.statusCode)).toEqual([201, 201]);
    expect(await count("contacts")).toBe(1);
    expect(await count("client_accounts")).toBe(1);
    const deals = [await dealFor(first), await dealFor(second)];
    expect(deals[0]).toEqual(deals[1]);
    expect(await enquiryContact(first)).toBe(deals[0]?.primary_contact_id);
    expect(await enquiryContact(second)).toBe(deals[0]?.primary_contact_id);
  });

  /** A tombstone: merged into the survivor, deleted with it, holding nothing. */
  async function mergedAway(name: string, survivor: string): Promise<string> {
    const id = randomUUID();
    await pool.query(
      "INSERT INTO contacts (id, venue_id, name, merged_into_id, deleted_at) VALUES ($1, $2, $3, $4, now())",
      [id, VENUE, name, survivor],
    );
    return id;
  }

  /** Whether another connection could lock the person this moment: "held"
   *  when someone holds their row. */
  async function rowLockOn(personId: string): Promise<"free" | "held"> {
    const probe = await pool.connect();
    try {
      await probe.query("BEGIN");
      await probe.query("SELECT id FROM contacts WHERE id = $1 FOR UPDATE NOWAIT", [personId]);
      return "free";
    } catch (error) {
      // lock_not_available
      if (error instanceof Error && "code" in error && error.code === "55P03") return "held";
      throw error;
    } finally {
      await probe.query("ROLLBACK");
      probe.release();
    }
  }

  it("deals with the email's holder when the enquiry's person was merged away", async () => {
    const isla = await person({ name: "Isla Grant", email: "isla.grant@example.test" });
    const home = await household("The Grant household", isla);
    const tombstone = await mergedAway("Isla Grant", isla);
    const enquiryId = await enquiry({ name: "Isla Grant", email: "isla.grant@example.test", contactId: tombstone });
    const before = { contacts: await count("contacts"), accounts: await count("client_accounts") };

    const res = await createFrom(enquiryId);
    expect(res.statusCode, res.body).toBe(201);
    expect(await dealFor(enquiryId)).toEqual({ primary_contact_id: isla, client_account_id: home });
    expect(await enquiryContact(enquiryId)).toBe(isla);
    expect({ contacts: await count("contacts"), accounts: await count("client_accounts") }).toEqual(before);
  });

  it("deals with a new person when the enquiry's person was erased", async () => {
    const erased = randomUUID();
    await pool.query("INSERT INTO contacts (id, venue_id, name, erased_at) VALUES ($1, $2, 'Erased', now())", [erased, VENUE]);
    const enquiryId = await enquiry({ name: "Eilidh Moffat", email: "eilidh.moffat@example.test", contactId: erased });

    const res = await createFrom(enquiryId);
    expect(res.statusCode, res.body).toBe(201);
    const deal = await dealFor(enquiryId);
    expect(deal.primary_contact_id).not.toBe(erased);
    expect(await enquiryContact(enquiryId)).toBe(deal.primary_contact_id);
    const { rows: made } = await pool.query(
      "SELECT name, email, role_label, source_enquiry_id FROM contacts WHERE id = $1",
      [deal.primary_contact_id],
    );
    expect(made).toEqual([{
      name: "Eilidh Moffat", email: "eilidh.moffat@example.test", role_label: "Primary event contact", source_enquiry_id: enquiryId,
    }]);
    const { rows: untouched } = await pool.query("SELECT client_account_id, role_label FROM contacts WHERE id = $1", [erased]);
    expect(untouched).toEqual([{ client_account_id: null, role_label: null }]);
  });

  it("keeps no lock on a linked person who is not live while it finds who the deal is with", async () => {
    const isla = await person({ name: "Isla Grant", email: "isla.grant@example.test" });
    const tombstone = await mergedAway("Isla Grant", isla);
    const enquiryId = await enquiry({ name: "Isla Grant", email: "isla.grant@example.test", contactId: tombstone });

    await db.transaction(async (tx) => {
      const found = await ensureEnquiryPerson(tx, {
        id: enquiryId, venueId: VENUE, contactId: tombstone, email: "isla.grant@example.test", name: "Isla Grant", phone: null,
      }, null);
      expect(found).toEqual({ contactId: isla, created: false });
      // Still inside the transaction: the person it goes on with is held, the
      // tombstone it looked at is not, so contacts are never held out of order.
      expect(await rowLockOn(isla)).toBe("held");
      expect(await rowLockOn(tombstone)).toBe("free");
    });
  });

  it("writes the deal while another deal's foreign keys hold the household", async () => {
    const una = await person({ name: "Una Kerr", email: "una.kerr@example.test" });
    const home = await household("The Kerr household", una);
    const enquiryId = await enquiry({ name: "Una Kerr", email: "una.kerr@example.test", contactId: una });

    // Another deal being written against the household holds it FOR KEY
    // SHARE, as its foreign key check does, and would ask for the person next.
    const otherDeal = await pool.connect();
    let answer: number | "waiting";
    try {
      await otherDeal.query("BEGIN");
      await otherDeal.query("SELECT 1 FROM client_accounts WHERE id = $1 FOR KEY SHARE", [home]);
      const pressing = createFrom(enquiryId);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waited = new Promise<"waiting">((resolve) => { timer = setTimeout(() => { resolve("waiting"); }, 3000); });
      const first = await Promise.race([pressing, waited]);
      clearTimeout(timer);
      answer = first === "waiting" ? first : first.statusCode;
      await otherDeal.query("COMMIT");
      // Settles either way once the other deal is done.
      await pressing;
    } catch (error) {
      await otherDeal.query("ROLLBACK");
      throw error;
    } finally {
      otherDeal.release();
    }
    expect(answer).toBe(201);
    expect(await dealFor(enquiryId)).toEqual({ primary_contact_id: una, client_account_id: home });
  }, 20_000);

  // -------------------------------------------------------------------------
  // An opportunity is made of an enquiry that was sent and asks to book. A
  // draft is still its client's own, and a request (for access to the
  // workspace, or about Venviewer) books nothing: neither becomes a deal, and
  // the refused press leaves every table as it was.
  // -------------------------------------------------------------------------

  describe("an enquiry that no opportunity is made from", () => {
    const NOT_SENT = {
      error: "This enquiry has not been sent yet, so it cannot become an opportunity.",
      code: "ENQUIRY_NOT_SENT",
    };
    const BOOKS_NOTHING = {
      error: "This request asks to book nothing, so no opportunity is made from it.",
      code: "NOT_A_BOOKING_ENQUIRY",
    };

    it.each([
      ["a draft for a wedding", "draft", "wedding", NOT_SENT],
      ["a draft of an access request", "draft", VENUE_ACCESS_ENQUIRY_TYPE, NOT_SENT],
      ["an access request", "submitted", VENUE_ACCESS_ENQUIRY_TYPE, BOOKS_NOTHING],
      ["a venue asking about Venviewer", "submitted", VENVIEWER_PRICING_ENQUIRY_TYPE, BOOKS_NOTHING],
      ["an access request with a space on each side of its type", "submitted", ` ${VENUE_ACCESS_ENQUIRY_TYPE} `, BOOKS_NOTHING],
      // As a request marked done is stored.
      ["an access request marked done", "archived", VENUE_ACCESS_ENQUIRY_TYPE, BOOKS_NOTHING],
    ] as const)("refuses %s, and writes nothing", async (_what, state, eventType, answer) => {
      const enquiryId = await enquiry({ name: "Elaine Fraser", email: "elaine.fraser@example.test", state, eventType });
      const before = await everything();

      const res = await createFrom(enquiryId);
      expect(res.statusCode, res.body).toBe(422);
      expect(res.json<unknown>()).toEqual(answer);
      expect(await everything()).toEqual(before);
    });

    it("does not touch the person a refused request already names", async () => {
      const rhona = await person({ name: "Rhona Tait", email: "rhona.tait@example.test", lastContactAt: "2026-01-05T10:00:00.000Z" });
      const enquiryId = await enquiry({
        name: "Rhona Tait", email: "rhona.tait@example.test", contactId: rhona, state: "submitted", eventType: VENUE_ACCESS_ENQUIRY_TYPE,
      });
      const before = await everything();

      const res = await createFrom(enquiryId);
      expect(res.statusCode, res.body).toBe(422);
      expect(res.json<unknown>()).toEqual(BOOKS_NOTHING);
      expect(await everything()).toEqual(before);
    });

    // Such deals were made before the press refused, or are written by hand.
    // Once the deal is deleted there is none to land on: the press is refused.
    it.each([
      ["a draft", "draft", "wedding", NOT_SENT],
      ["a request", "submitted", VENUE_ACCESS_ENQUIRY_TYPE, BOOKS_NOTHING],
    ] as const)("still lands on the opportunity that a draft or a request already has: %s", async (_what, state, eventType, answer) => {
      const enquiryId = await enquiry({ name: "Elaine Fraser", email: "elaine.fraser@example.test", state, eventType });
      const dealId = randomUUID();
      await pool.query(
        `INSERT INTO opportunities (id, venue_id, source_enquiry_id, title, stage, estimated_value_minor, currency, next_action)
         VALUES ($1, $2, $3, 'Made before', 'new', 0, 'GBP', 'Follow up')`,
        [dealId, VENUE, enquiryId],
      );
      const before = await everything();

      const landed = await createFrom(enquiryId);
      expect(landed.statusCode, landed.body).toBe(200);
      expect(landed.json<FromEnquiryBody>().data).toMatchObject({ created: false, opportunity: { id: dealId } });
      expect(await everything()).toEqual(before);

      await pool.query("UPDATE opportunities SET deleted_at = now() WHERE id = $1", [dealId]);
      const afterwards = await everything();
      const refused = await createFrom(enquiryId);
      expect(refused.statusCode, refused.body).toBe(422);
      expect(refused.json<unknown>()).toEqual(answer);
      expect(await everything()).toEqual(afterwards);
    });

    it.each([
      ["submitted", "wedding"],
      ["under_review", "wedding"],
      ["approved", "wedding"],
      ["rejected", "wedding"],
      ["withdrawn", "wedding"],
      ["archived", "wedding"],
      ["submitted", null],
    ] as const)("still makes an opportunity of every other enquiry: %s, its type %s", async (state, eventType) => {
      const enquiryId = await enquiry({ name: "Elaine Fraser", email: "elaine.fraser@example.test", state, eventType });

      const res = await createFrom(enquiryId);
      expect(res.statusCode, res.body).toBe(201);
      const { created, opportunity } = res.json<FromEnquiryBody>().data;
      expect(created).toBe(true);
      expect(await dealFor(enquiryId)).toEqual({
        primary_contact_id: opportunity.primaryContactId, client_account_id: opportunity.clientAccountId,
      });
    });

    it("tells nobody else what the enquiry is", async () => {
      const enquiryId = await enquiry({ name: "Elaine Fraser", email: "elaine.fraser@example.test", state: "draft" });
      for (const as of [headers("hallkeeper"), headers("staff", OTHER_VENUE)]) {
        const res = await createFrom(enquiryId, as);
        expect(res.statusCode, res.body).toBe(403);
        expect(res.json<{ code: string }>().code).toBe("FORBIDDEN");
      }
      const missing = await createFrom(randomUUID());
      expect(missing.statusCode, missing.body).toBe(404);
      expect(missing.json<{ code: string }>().code).toBe("NOT_FOUND");
    });
  });

  // -------------------------------------------------------------------------
  // The first step of a new opportunity, and the task it is given, are due at
  // noon on the venue's tomorrow. Only the server's date is held.
  // -------------------------------------------------------------------------

  describe("when an opportunity's first step is due", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    /** When the deal a press at this moment makes is due, and when its task is, as the tables hold them. */
    async function dueWhenPressedAt(now: string): Promise<{ readonly deal: string | undefined; readonly tasks: readonly string[] }> {
      const enquiryId = await enquiry({ name: "Elaine Fraser", email: "elaine.fraser@example.test" });
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.parse(now));
      const res = await createFrom(enquiryId);
      expect(res.statusCode, res.body).toBe(201);
      const { id } = res.json<FromEnquiryBody>().data.opportunity;
      const { rows: deals } = await pool.query<{ due: Date }>("SELECT next_action_due_at AS due FROM opportunities WHERE id = $1", [id]);
      const { rows: tasks } = await pool.query<{ due: Date }>("SELECT due_at AS due FROM follow_up_tasks WHERE opportunity_id = $1", [id]);
      return { deal: deals[0]?.due.toISOString(), tasks: tasks.map((task) => task.due.toISOString()) };
    }

    it("is tomorrow at noon in Glasgow, though it is still yesterday in UTC", async () => {
      // Half past midnight on 1 July, by the venue's clock.
      expect(await dueWhenPressedAt("2026-06-30T23:30:00.000Z"))
        .toEqual({ deal: "2026-07-02T11:00:00.000Z", tasks: ["2026-07-02T11:00:00.000Z"] });
    });

    it("goes by the clock of the enquiry's own venue", async () => {
      await pool.query("UPDATE venues SET timezone = 'Pacific/Auckland' WHERE id = $1", [VENUE]);
      // One in the morning on 2 July there.
      expect(await dueWhenPressedAt("2026-07-01T13:00:00.000Z"))
        .toEqual({ deal: "2026-07-03T00:00:00.000Z", tasks: ["2026-07-03T00:00:00.000Z"] });
    });
  });

  it("returns the pipeline newest first", async () => {
    const body = await pipeline();
    expect(body.data.opportunities.map((row) => row.title)).toEqual([
      "Opportunity 5", "Opportunity 4", "Opportunity 3", "Opportunity 2", "Opportunity 1",
    ]);
  });

  it("pages without repeating or dropping a row, and reports the true total", async () => {
    const first = await pipeline("?limit=2&offset=0");
    const second = await pipeline("?limit=2&offset=2");
    const third = await pipeline("?limit=2&offset=4");

    expect(first.data.page.total).toBe(5);
    expect(first.data.opportunities).toHaveLength(2);
    expect(second.data.opportunities).toHaveLength(2);
    expect(third.data.opportunities).toHaveLength(1);

    const seen = [...first.data.opportunities, ...second.data.opportunities, ...third.data.opportunities]
      .map((row) => row.id);
    expect(new Set(seen).size).toBe(5);
  });

  it("hands the board the numbers it needs to page honestly", async () => {
    // Stage counts span the whole pipeline, so a board without these reads
    // "qualified 4" above one card and offers no way to the rest.
    const page = await pipeline("?limit=2&offset=2");
    expect(page.data.page).toMatchObject({ total: 5, limit: 2, offset: 2 });
    expect(page.data.page.taskLimit).toBeGreaterThan(0);
  });

  it("orders the desk's view by when each open deal's next step is due, then the closed, and leaves the archived out", async () => {
    const due = async (suffix: number, at: string | null): Promise<void> => {
      await pool.query("UPDATE opportunities SET next_action_due_at = $2 WHERE id = $1", [opportunityId(suffix), at]);
    };
    await due(1, "2026-10-09T09:00:00.000Z");
    await due(2, null);
    await due(3, "2026-10-02T09:00:00.000Z");
    await due(4, "2026-10-05T09:00:00.000Z");
    // Won and lost come last, most recently closed first, whatever their dates.
    await pool.query("UPDATE opportunities SET closed_at = '2026-09-20T10:00:00Z', next_action_due_at = '2026-09-01T09:00:00Z' WHERE id = $1", [opportunityId(5)]);
    await pool.query(
      `INSERT INTO opportunities (id, venue_id, title, stage, estimated_value_minor, currency, next_action, closed_at, created_at, updated_at)
       VALUES ($1, $2, 'Lost later', 'lost', 50000, 'GBP', 'Record the reason', '2026-09-25T10:00:00Z', now(), now()),
              ($3, $2, 'Put away', 'archived', 70000, 'GBP', 'No next action', NULL, now(), now())`,
      [opportunityId(6), VENUE, opportunityId(7)],
    );

    const desk = await pipeline("?order=due");
    expect(desk.data.opportunities.map((row) => row.title)).toEqual([
      "Opportunity 3", "Opportunity 4", "Opportunity 1", "Opportunity 2", "Lost later", "Opportunity 5",
    ]);
    expect(desk.data.page.total).toBe(6);
    // Paging the desk's order repeats and drops nothing.
    const pages = await Promise.all([0, 2, 4].map((offset) => pipeline(`?order=due&limit=2&offset=${String(offset)}`)));
    expect(pages.flatMap((page) => page.data.opportunities.map((row) => row.title)))
      .toEqual(desk.data.opportunities.map((row) => row.title));
    // The board's own order still has every deal, archived included, newest first.
    expect((await pipeline()).data.page.total).toBe(7);
  });

  it("says what the deals at each stage are worth, over the whole pipeline", async () => {
    const page = await pipeline("?limit=1&order=due");
    // Opportunities 1–4 are qualified (100k–400k); 5 is won (500k).
    expect(page.data.stageValues["qualified"]).toBe(1_000_000);
    expect(page.data.stageValues["won"]).toBe(500_000);
    expect(page.data.stageValues["lost"]).toBe(0);
    // Another venue's 9,000,000 is in none of them.
    expect(Object.values(page.data.stageValues).reduce((sum, value) => sum + value, 0)).toBe(1_500_000);
  });

  it("shows one stage when asked, and pages it honestly", async () => {
    const won = await pipeline("?order=due&stage=won");
    expect(won.data.opportunities.map((row) => row.title)).toEqual(["Opportunity 5"]);
    expect(won.data.page.total).toBe(1);
    const qualified = await pipeline("?stage=qualified&limit=3");
    expect(qualified.data.page.total).toBe(4);
    expect(qualified.data.opportunities).toHaveLength(3);
    const refused = await server.inject({ method: "GET", url: "/crm/pipeline?stage=nonsense", headers: headers("staff") });
    expect(refused.statusCode).toBe(400);
  });

  it("counts the open deals whose next step is due today or already past, on the venue's calendar", async () => {
    // Glasgow's today at noon, yesterday, and a week on; the won deal's past
    // date is history, not a step anyone owes.
    await pool.query(
      `UPDATE opportunities SET next_action_due_at = CASE id
         WHEN $1 THEN ((now() AT TIME ZONE 'Europe/London')::date + time '12:00') AT TIME ZONE 'Europe/London'
         WHEN $2 THEN ((now() AT TIME ZONE 'Europe/London')::date - 1 + time '12:00') AT TIME ZONE 'Europe/London'
         WHEN $3 THEN ((now() AT TIME ZONE 'Europe/London')::date + 7 + time '12:00') AT TIME ZONE 'Europe/London'
         WHEN $4 THEN ((now() AT TIME ZONE 'Europe/London')::date - 3 + time '12:00') AT TIME ZONE 'Europe/London'
       END WHERE id IN ($1, $2, $3, $4)`,
      [opportunityId(1), opportunityId(2), opportunityId(3), opportunityId(5)],
    );
    const body = await pipeline("?order=due&limit=1");
    expect(body.data.due).toEqual({ overdue: 1, today: 1 });
  });

  it("names the deal each open follow-up is for", async () => {
    await pool.query(
      "INSERT INTO follow_up_tasks (opportunity_id, title, status, due_at) VALUES ($1, 'Send the menu', 'open', '2026-10-01T12:00:00Z')",
      [opportunityId(3)],
    );
    const tasks = (await pipeline()).data.todayTasks as readonly { title: string; opportunityTitle?: string | null }[];
    expect(tasks).toEqual([expect.objectContaining({ title: "Send the menu", opportunityTitle: "Opportunity 3" })]);
  });

  it("names who each deal is with, and never another venue's contact", async () => {
    const ailsa = randomUUID();
    const stranger = randomUUID();
    await pool.query(
      `INSERT INTO contacts (id, venue_id, name, email) VALUES ($1, $2, 'Ailsa Henderson', 'ailsa@example.test'), ($3, $4, 'Somebody Else', 'else@example.test')`,
      [ailsa, VENUE, stranger, OTHER_VENUE],
    );
    await pool.query("UPDATE opportunities SET primary_contact_id = $2 WHERE id = $1", [opportunityId(1), ailsa]);
    await pool.query("UPDATE opportunities SET primary_contact_id = $2 WHERE id = $1", [opportunityId(2), stranger]);
    const rows = (await pipeline("?order=due")).data.opportunities;
    expect(rows.find((row) => row.id === opportunityId(1))?.contactName).toBe("Ailsa Henderson");
    expect(rows.find((row) => row.id === opportunityId(2))?.contactName).toBeNull();
  });

  it("counts stages over the whole pipeline, not over the page", async () => {
    const page = await pipeline("?limit=1");
    expect(page.data.opportunities).toHaveLength(1);
    // Four qualified plus one won exist; a page of one must still say so.
    expect(page.data.stageCounts["qualified"]).toBe(4);
    expect(page.data.stageCounts["won"]).toBe(1);
    // Every stage in the vocabulary is present, not only the occupied ones.
    expect(page.data.stageCounts["lost"]).toBe(0);
  });

  it("serves one pipeline value that excludes closed stages and ignores paging", async () => {
    // 100k + 200k + 300k + 400k are open; the 500k "won" row is not pipeline.
    const full = await pipeline();
    const onePage = await pipeline("?limit=1");
    expect(full.data.pipelineValueMinor).toBe(1_000_000);
    expect(onePage.data.pipelineValueMinor).toBe(1_000_000);
    expect(full.data.currency).toBe("GBP");

    const valueRes = await server.inject({
      method: "GET", url: "/crm/pipeline/value", headers: headers("staff"),
    });
    expect(valueRes.statusCode).toBe(200);
    const value = JSON.parse(valueRes.body) as { data: { totalMinor: number; currency: string } };
    // The board and the dedicated value route must agree exactly.
    expect(value.data.totalMinor).toBe(full.data.pipelineValueMinor);
  });

  it("never adds a deal held in another currency to the pound figures", async () => {
    // A row written outside the desk, in euros. The figures are labelled
    // pounds, so it is in none of them; its stage still counts it.
    await pool.query(
      `INSERT INTO opportunities (id, venue_id, title, stage, estimated_value_minor, currency, next_action, created_at, updated_at)
       VALUES ($1, $2, 'Euro deal', 'qualified', 700000, 'EUR', 'Follow up', now(), now())`,
      [opportunityId(20), VENUE],
    );
    const board = await pipeline();
    expect(board.data.currency).toBe("GBP");
    expect(board.data.pipelineValueMinor).toBe(1_000_000);
    expect(board.data.stageValues["qualified"]).toBe(1_000_000);
    expect(board.data.stageCounts["qualified"]).toBe(5);
    const valueRes = await server.inject({ method: "GET", url: "/crm/pipeline/value", headers: headers("staff") });
    expect(valueRes.statusCode, valueRes.body).toBe(200);
    expect((JSON.parse(valueRes.body) as { data: { totalMinor: number } }).data.totalMinor).toBe(1_000_000);
  });

  it("totals a pipeline past a 32-bit sum instead of failing", async () => {
    // Each opportunity fits in its integer column, but a venue's open pipeline
    // is their sum: three at £10,000,000 are 3,000,000,000 minor units, past
    // the 2,147,483,647 an int cast can hold. The dashboard's own totals are
    // bounded only by exact integer precision, and so is this one.
    for (let index = 11; index <= 13; index += 1) {
      await pool.query(
        `INSERT INTO opportunities (id, venue_id, title, stage, estimated_value_minor, currency, next_action, created_at, updated_at)
         VALUES ($1, $2, $3, 'qualified', 1000000000, 'GBP', 'Follow up', now(), now())`,
        [opportunityId(index), VENUE, `Large opportunity ${String(index)}`],
      );
    }
    const expected = 1_000_000 + 3_000_000_000;
    expect((await pipeline()).data.pipelineValueMinor).toBe(expected);
    const valueRes = await server.inject({ method: "GET", url: "/crm/pipeline/value", headers: headers("staff") });
    expect(valueRes.statusCode, valueRes.body).toBe(200);
    expect((JSON.parse(valueRes.body) as { data: { totalMinor: number } }).data.totalMinor).toBe(expected);
  });

  it("keeps the venue boundary", async () => {
    const body = await pipeline();
    expect(body.data.page.total).toBe(5);
    expect(body.data.opportunities.some((row) => row.title === "Other venue")).toBe(false);
  });

  it("scopes open follow-ups to the venue rather than to the loaded page", async () => {
    await pool.query(
      "INSERT INTO follow_up_tasks (opportunity_id, title, due_at, status) VALUES ($1, 'Call the client', $2, 'open')",
      [opportunityId(1), "2026-09-20T09:00:00.000Z"],
    );
    await pool.query(
      "INSERT INTO follow_up_tasks (opportunity_id, title, due_at, status) VALUES ($1, 'Send the quote', $2, 'open')",
      [opportunityId(5), "2026-09-18T09:00:00.000Z"],
    );
    await pool.query(
      "INSERT INTO follow_up_tasks (opportunity_id, title, due_at, status) VALUES ($1, 'Already done', $2, 'done')",
      [opportunityId(2), "2026-09-19T09:00:00.000Z"],
    );

    // A one-row page must still surface the task hanging off a row it did not
    // return; the old code only looked at the current page's opportunity ids.
    const page = await pipeline("?limit=1");
    expect(page.data.page.taskTotal).toBe(2);
    expect(page.data.todayTasks.map((task) => task.title)).toEqual([
      "Send the quote", "Call the client", // due 18th before due 20th
    ]);
  });

  it("leaves out what was still owed on a deal that has been archived, from the list and from its count", async () => {
    const owe = (deal: number, title: string) => pool.query(
      "INSERT INTO follow_up_tasks (opportunity_id, title, due_at, status) VALUES ($1, $2, '2026-09-18T09:00:00.000Z', 'open')", [opportunityId(deal), title]);
    await owe(1, "Chase a deal put away");
    await owe(2, "Call the client");
    await pool.query("UPDATE opportunities SET stage = 'archived' WHERE id = $1", [opportunityId(1)]);
    const page = await pipeline();
    expect(page.data.todayTasks.map((task) => task.title)).toEqual(["Call the client"]);
    expect(page.data.page.taskTotal).toBe(1);
  });

  it("serves a venue's own admin, who used to be 403'd on their own pipeline", async () => {
    const board = await server.inject({ method: "GET", url: "/crm/pipeline", headers: headers("admin") });
    expect(board.statusCode).toBe(200);
    const value = await server.inject({ method: "GET", url: "/crm/pipeline/value", headers: headers("admin") });
    expect(value.statusCode).toBe(200);
  });

  it("serves the manager and sales roles the commercial capability now covers", async () => {
    for (const role of ["manager", "sales"]) {
      const res = await server.inject({ method: "GET", url: "/crm/pipeline", headers: headers(role) });
      expect(res.statusCode, `role ${role}`).toBe(200);
    }
  });

  it("rejects a role the commercial API does not serve", async () => {
    const res = await server.inject({ method: "GET", url: "/crm/pipeline", headers: headers("planner", null) });
    expect(res.statusCode).toBe(403);
    // A hallkeeper runs the room; the commercial board is not theirs.
    const hallkeeper = await server.inject({ method: "GET", url: "/crm/pipeline", headers: headers("hallkeeper") });
    expect(hallkeeper.statusCode).toBe(403);
  });

  it("validates pagination input before touching the database", async () => {
    const res = await server.inject({
      method: "GET", url: "/crm/pipeline?limit=0", headers: headers("staff"),
    });
    expect(res.statusCode).toBe(400);
  });
});
