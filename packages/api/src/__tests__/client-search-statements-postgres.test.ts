import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { normalisePhone } from "@omnitwin/types";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import * as schema from "../db/schema.js";
import { clientRoutes } from "../routes/clients.js";

// ---------------------------------------------------------------------------
// What the client search asks of the database, on the migrated disposable one.
//
// A search is made while the client is on the phone, and each question to the
// database waits for the one before it. So the questions are counted here,
// never timed: as many for twelve people as for one. Its lists are found
// through the trigram indexes (migration client_search_indexes), by the
// search's own statement: a condition that comes apart from its index reads the
// whole table again and says nothing, so this asks the planner. And what narrows
// a list must never lose a row that the exact test finds.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Client search statement tests require the explicit disposable platform database");
  }
}

const Found = z.object({ data: z.object({
  users: z.array(z.object({ id: z.string() })),
  guestLeads: z.array(z.object({ id: z.string() })),
  contacts: z.array(z.object({ id: z.string(), name: z.string() })),
  accounts: z.array(z.object({ id: z.string() })),
  people: z.array(z.object({ records: z.array(z.object({ kind: z.string(), id: z.string() })) })),
}) });

/** An address nobody else has, all letters: a number asked for never finds it by chance. */
function address(): string {
  return `${randomUUID().replace(/[\d-]/gu, (one) => "ghijklmnop"[Number(one)] ?? "")}@statements.invalid`;
}

/** The settings a search changes for itself. */
const SETTINGS = "current_setting('pg_trgm.word_similarity_threshold') AS close, current_setting('random_page_cost') AS page, current_setting('jit') AS jit";

/** Five hundred rows of nobody's in each table the search looks through. */
const ROWS = [
  "INSERT INTO users (email, name, role) SELECT 'row' || n || '@statements.invalid', 'Row ' || n, 'client' FROM generate_series(1, 500) n",
  "INSERT INTO guest_leads (email, name) SELECT 'row' || n || '@statements.invalid', 'Row ' || n FROM generate_series(1, 500) n",
  `WITH people AS (INSERT INTO contacts (venue_id, name) SELECT $1, 'Row ' || n FROM generate_series(1, 500) n RETURNING venue_id, id)
   INSERT INTO contact_points (venue_id, contact_id, kind, value, display_value, is_primary)
   SELECT venue_id, id, 'phone', '0131' || lpad((row_number() OVER ())::text, 7, '0'), 'Row', true FROM people`,
  "INSERT INTO client_accounts (venue_id, name) SELECT $1, 'Row ' || n FROM generate_series(1, 500) n",
  "INSERT INTO configurations (venue_id, space_id, name, layout_style) SELECT $1, $2, 'Row ' || n, 'custom' FROM generate_series(1, 500) n",
  "INSERT INTO opportunities (venue_id, title) SELECT $1, 'Row ' || n FROM generate_series(1, 500) n",
  "INSERT INTO proposals (venue_id, title) SELECT $1, 'Row ' || n FROM generate_series(1, 500) n",
];

describe.skipIf(target === undefined)("what the client search asks the database", () => {
  let pool: Pool;
  let server: FastifyInstance;
  let spaceId: string;
  const venueId = randomUUID();
  const sent: { readonly query: string; readonly params: readonly unknown[] }[] = [];

  /** The search's routes on a pool of their own, whose sessions start with these options. */
  async function serve(options?: string): Promise<{ pool: Pool; server: FastifyInstance }> {
    if (target === undefined) throw new Error("Explicit test database required");
    // One connection: whatever a search leaves on it, the next question sees.
    const own = new Pool({ connectionString: target, application_name: `client_search_statements_${randomUUID()}`, max: 1, ...(options === undefined ? {} : { options }) });
    const app = Fastify();
    const db = drizzle(own, { schema, logger: { logQuery: (query, params) => { sent.push({ query, params }); } } });
    await app.register(clientRoutes, { db, prefix: "/clients" });
    await app.ready();
    return { pool: own, server: app };
  }

  async function search(q: string, app: FastifyInstance = server, everyVenue = false): Promise<z.infer<typeof Found>["data"]> {
    sent.length = 0;
    const user = { id: randomUUID(), email: "asks@statements.invalid", role: "staff", platformRole: everyVenue ? "admin" : "none", venueId: everyVenue ? null : venueId };
    const response = await app.inject({
      method: "GET", url: `/clients/search?q=${encodeURIComponent(q)}`, headers: { authorization: `Bearer ${JSON.stringify(user)}` },
    });
    expect(response.statusCode, response.body).toBe(200);
    return Found.parse(response.json()).data;
  }

  async function id(text: string, values: readonly unknown[]): Promise<string> {
    const [row] = (await pool.query<{ id: string }>(text, [...values])).rows;
    if (row === undefined) throw new Error("The fixture wrote no row");
    return row.id;
  }

  /** One client in full: an account, the enquiry it sent, the lead of that enquiry and the person it is filed under. */
  async function client(name: string): Promise<{ user: string; lead: string; contact: string }> {
    const email = address();
    const user = await id("INSERT INTO users (email, name, role) VALUES ($1, $2, 'client') RETURNING id", [email, name]);
    const contact = await id("INSERT INTO contacts (venue_id, name, email) VALUES ($1, $2, $3) RETURNING id", [venueId, name, email]);
    const enquiry = await id(
      "INSERT INTO enquiries (venue_id, space_id, user_id, contact_id, name, email, guest_email, state) VALUES ($1, $2, $3, $4, $5, $6, $7, 'submitted') RETURNING id",
      [venueId, spaceId, user, contact, name, email, email],
    );
    const lead = await id("INSERT INTO guest_leads (email, name, first_enquiry_id, converted_to_user_id) VALUES ($1, $2, $3, $4) RETURNING id", [email, name, enquiry, user]);
    return { user, lead, contact };
  }

  beforeAll(async () => {
    ({ pool, server } = await serve());
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    await pool.query("INSERT INTO venues (id, name, slug, address) VALUES ($1, 'Statements venue', $2, 'Test only')", [venueId, venueId]);
    spaceId = await id(
      "INSERT INTO spaces (venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline) VALUES ($1, 'TEST ONLY room', $2, 10, 10, 3, '[]') RETURNING id",
      [venueId, `room-${venueId}`],
    );
  }, 60_000);

  afterAll(async () => { await server?.close(); await pool?.end(); });

  it("asks as many questions for twelve people as for one, and two fewer when nobody is found", async () => {
    await client("Ishbel Quernstone");
    for (let n = 0; n < 12; n += 1) await client(`Marsaili Thornquist ${String(n)}`);

    const nobody = await search("zzqxv");
    expect(nobody.people).toEqual([]);
    // Begin, what the search sets for itself, the seven lists, commit.
    expect(sent.map(({ query }) => query)).toEqual([
      expect.stringMatching(/^begin /u), expect.stringContaining("set_config"), expect.stringMatching(/ AS "users", .* AS "proposals"$/su), "commit",
    ]);

    const one = await search("quernstone");
    expect(one.people).toHaveLength(1);
    expect(one.people[0]?.records).toHaveLength(3);
    const twelve = await search("thornquist");
    expect(twelve.people).toHaveLength(12);
    expect(twelve.people.every((person) => person.records.length === 3)).toBe(true);
    // And between them: what those found stand on, and the enquiries that name them, which lead to nobody else.
    expect(sent).toHaveLength(6);
  });

  it("asks one question more for each step further along a person's links", async () => {
    // The lead carries the name. Its account goes by another, and enquired again, signed in, which the office filed under a person.
    const { user, contact } = await client("Eilidh Farquarson");
    await pool.query("UPDATE users SET name = 'E. F.' WHERE id = $1", [user]);
    await pool.query("UPDATE contacts SET name = 'Nobody Yet' WHERE id = $1", [contact]);
    await pool.query("UPDATE enquiries SET user_id = NULL, contact_id = NULL WHERE user_id = $1", [user]);
    await pool.query(
      "INSERT INTO enquiries (venue_id, space_id, user_id, contact_id, name, email, state) VALUES ($1, $2, $3, $4, 'E. F.', 'ef@statements.invalid', 'submitted')",
      [venueId, spaceId, user, contact],
    );
    const found = await search("farquarson");
    expect(found.people).toHaveLength(1);
    expect(found.people[0]?.records.map((record) => record.kind)).toEqual(["contact", "user", "lead"]);
    // The lead's enquiry, whose lead became the account; the account's, filed under the person; the person's, and nobody new.
    expect(sent).toHaveLength(8);
  });

  it("finds a name by its sound though the database's own limit is stricter, and leaves its settings to no one", async () => {
    await pool.query("INSERT INTO contacts (venue_id, name) VALUES ($1, 'Fiona MacTavishwell')", [venueId]);
    const strict = await serve("-c pg_trgm.word_similarity_threshold=0.95 -c random_page_cost=3 -c jit=on");
    try {
      const found = await search("Mctavishwell", strict.server);
      expect(found.contacts.map((row) => row.name)).toEqual(["Fiona MacTavishwell"]);
      expect((await strict.pool.query(`SELECT ${SETTINGS}`)).rows).toEqual([{ close: "0.95", page: "3", jit: "on" }]);
    } finally {
      await strict.server.close();
      await strict.pool.end();
    }
  });

  it("finds every list through its index, asked in the words the index is written in", async () => {
    // Each index the search's own statement can use for what was typed, with the condition it answers.
    const answered = async (typed: string): Promise<Map<string, string>> => {
      // Of every venue: with one venue named, a small table is as well read by its venue's index.
      await search(typed, server, true);
      const lists = sent.find(({ query }) => query.includes(' AS "users"'));
      if (lists === undefined) throw new Error("The lists were not asked for together");
      const found = new Map<string, string>();
      const connection = await pool.connect();
      try {
        await connection.query("BEGIN");
        // On a small table reading every row is the cheapest way. So each has rows here, gone again with this transaction,
        // and reading one is dear: the planner is asked what an index can answer, not what it would rather do.
        for (const rows of ROWS) await connection.query(rows, rows.includes("$2") ? [venueId, spaceId] : rows.includes("$1") ? [venueId] : []);
        await connection.query("ANALYZE users, guest_leads, contacts, contact_points, client_accounts, configurations, opportunities, proposals");
        await connection.query("SET LOCAL enable_seqscan = off");
        await connection.query("SET LOCAL cpu_tuple_cost = 100");
        const { rows } = await connection.query<{ "QUERY PLAN": unknown }>(`EXPLAIN (FORMAT JSON) ${lists.query}`, [...lists.params]);
        const look = (node: unknown): void => {
          if (typeof node !== "object" || node === null) return;
          const scan = z.object({ "Index Name": z.string(), "Index Cond": z.string() }).safeParse(node);
          if (scan.success) found.set(scan.data["Index Name"], `${found.get(scan.data["Index Name"]) ?? ""}\n${scan.data["Index Cond"]}`);
          Object.values(node).forEach(look);
        };
        look(rows[0]?.["QUERY PLAN"]);
      } finally {
        await connection.query("ROLLBACK");
        connection.release();
      }
      return found;
    };
    const words = await answered("henderson");
    for (const name of [
      "users_search_trgm_idx", "guest_leads_search_trgm_idx", "contacts_search_trgm_idx", "client_accounts_name_trgm_idx",
      "configurations_name_trgm_idx", "opportunities_title_trgm_idx", "proposals_title_trgm_idx",
    ]) {
      expect(words.get(name), name).toContain("~~* '%henderson%'");
      expect(words.get(name), name).toContain("%> 'henderson'");
    }
    // A deal by its client's name.
    expect([...words.keys()]).toContain("opportunities_primary_contact_idx");

    const digits = await answered("0141 496 0777");
    for (const name of ["users_search_trgm_idx", "guest_leads_search_trgm_idx"]) {
      expect(digits.get(name), name).toMatch(/regexp_replace\(.*~~ '%1414960777%'/u);
    }
    expect(digits.get("contact_points_value_trgm_idx")).toContain("~~ '%01414960777%'");
  });

  it("finds whoever holds the digits asked for, however either was typed, and nobody else", async () => {
    const typed = [
      "+44 (0)7700 900581", "0044 7700 900582", "07700-900-583", "+447700900584", "7700900585", "+ 44 7700 900586", "07700 900587 ext 12",
      "(0141) 496-0588", "+44 141 496 0589", "+33 7 70 09 00 58", "0770 0900 58", "44 7700 900581", "00447700900583", "0", "n/a", "",
    ];
    const holders: { readonly user: string; readonly lead: string; readonly contact: string; readonly digits: string }[] = [];
    for (const phone of typed) {
      const { user, lead, contact } = await client("Una Ringer");
      await pool.query("UPDATE users SET phone = $2 WHERE id = $1", [user, phone]);
      await pool.query("UPDATE guest_leads SET phone = $2 WHERE id = $1", [lead, phone]);
      const written = normalisePhone(phone) ?? "";
      const digits = written.replace(/\D/gu, "");
      if (digits !== "") {
        await pool.query("INSERT INTO contact_points (venue_id, contact_id, kind, value, display_value, is_primary) VALUES ($1, $2, 'phone', $3, $4, true)", [venueId, contact, written, phone]);
      }
      holders.push({ user, lead, contact, digits });
    }
    for (const asked of ["07700 9005", "+44 7700 900581", "0044 7700 900582", "7700900585", "900583", "0141 496 05", "+44 141 496 0589", "+33770090058", "44 7700 900581", "000000"]) {
      const digits = normalisePhone(asked)?.replace(/\D/gu, "") ?? "";
      const expected = holders.filter((holder) => holder.digits.includes(digits));
      const found = await search(asked);
      expect(found.users.map((row) => row.id).sort(), asked).toEqual(expected.map((holder) => holder.user).sort());
      expect(found.guestLeads.map((row) => row.id).sort(), asked).toEqual(expected.map((holder) => holder.lead).sort());
      expect(found.contacts.map((row) => row.id).sort(), asked).toEqual(expected.map((holder) => holder.contact).sort());
    }
  });

  it("shows the same twenty, in the same order, of more that share one name", async () => {
    const ids = Array.from({ length: 25 }, () => randomUUID()).sort();
    for (const accountId of [...ids].reverse()) {
      await pool.query("INSERT INTO client_accounts (id, venue_id, name) VALUES ($1, $2, 'Twinwell Society')", [accountId, venueId]);
    }
    expect((await search("twinwell")).accounts.map((row) => row.id)).toEqual(ids.slice(0, 20));
  });
});
