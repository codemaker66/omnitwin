import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "../db/schema.js";
import { clientRoutes } from "../routes/clients.js";
import { configurationRoutes } from "../routes/configurations.js";
import { publicConfigRoutes } from "../routes/public-configs.js";

// ---------------------------------------------------------------------------
// The client search on the migrated disposable database (T-635, roadmap X1).
//
// A name heard on the phone is often spelt otherwise: "Mcdonald" for
// "MacDonald", "Hendersen" for "Henderson". Only real rows under pg_trgm
// (migration 0081) show which of them the search finds, that "henderson"
// brings back the contact, the account, the deal and the proposal, that a
// hallkeeper finds none of the commercial record, and that another venue's
// clients stay out of it. Each question to the database waits for the one before
// it, so how many a search asks is counted here, never timed.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Client search tests require the explicit disposable platform database");
  }
}

/** Registered by migration 0067; present in every migrated database. */
const CHAIR = "7f1fb7a2-5210-57b1-9108-11255c059520";

interface Found {
  readonly contacts: readonly { readonly id: string; readonly name: string; readonly accountName: string | null }[];
  readonly accounts: readonly { readonly id: string; readonly name: string }[];
  readonly deals: readonly { readonly title: string; readonly contactName: string | null }[];
  readonly proposals: readonly { readonly title: string }[];
  readonly users: readonly unknown[];
  readonly guestLeads: readonly unknown[];
  readonly configurations: readonly unknown[];
  readonly people: readonly { readonly records: readonly { readonly kind: string }[] }[];
}

describe.skipIf(target === undefined)("client search on the migrated disposable database", () => {
  let pool: Pool;
  let server: FastifyInstance;
  const venueId = randomUUID();
  const otherVenueId = randomUUID();
  /** Each statement the routes have sent, in order. */
  const sent: string[] = [];

  function bearer(role: string, venue: string | null = venueId, platformRole: "none" | "admin" = "none"): { authorization: string } {
    return { authorization: `Bearer ${JSON.stringify({ id: randomUUID(), email: "search@clients.invalid", role, platformRole, venueId: venue })}` };
  }

  async function search(q: string, role = "staff", venue: string | null = venueId, platformRole: "none" | "admin" = "none"): Promise<Found> {
    const response = await server.inject({
      method: "GET", url: `/clients/search?q=${encodeURIComponent(q)}`, headers: bearer(role, venue, platformRole),
    });
    expect(response.statusCode).toBe(200);
    return response.json<{ data: Found }>().data;
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `client_search_${randomUUID()}` });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    const db = drizzle(pool, { schema, logger: { logQuery: (query) => { sent.push(query); } } });
    server = Fastify();
    await server.register(clientRoutes, { db, prefix: "/clients" });
    await server.ready();

    await db.insert(schema.venues).values([
      { id: venueId, name: "Search venue", slug: venueId, address: "Test only" },
      { id: otherVenueId, name: "Another venue", slug: otherVenueId, address: "Test only" },
    ]);
    const [account] = await db.insert(schema.clientAccounts).values({ venueId, name: "Henderson Family" }).returning();
    const [ailsa] = await db.insert(schema.contacts).values([
      { venueId, clientAccountId: account?.id, name: "Ailsa Henderson", email: `ailsa-${venueId}@search.invalid` },
    ]).returning();
    await db.insert(schema.contacts).values([
      { venueId, name: "Fiona MacDonald", email: `fiona-${venueId}@search.invalid` },
      { venueId, name: "Iain Robertson", email: `iain-${venueId}@search.invalid` },
      { venueId, name: "Gone Henderson", email: `gone-${venueId}@search.invalid`, deletedAt: new Date() },
      { venueId: otherVenueId, name: "Morag Henderson", email: `morag-${venueId}@search.invalid` },
    ]);
    const [deal] = await db.insert(schema.opportunities).values({
      venueId, title: "Wedding reception, 5 June", primaryContactId: ailsa?.id, guestCount: 160,
    }).returning();
    await db.insert(schema.opportunities).values({ venueId: otherVenueId, title: "Henderson ball" });
    await db.insert(schema.proposals).values([
      { venueId, opportunityId: deal?.id, title: "Henderson wedding proposal" },
      { venueId: otherVenueId, title: "Henderson ball proposal" },
    ]);
  }, 60_000);

  afterAll(async () => { await server?.close(); await pool?.end(); });

  it("finds a MacDonald asked for as Mcdonald, and not a stranger", async () => {
    const found = await search("Mcdonald");
    expect(found.contacts.map((contact) => contact.name)).toEqual(["Fiona MacDonald"]);
  });

  it("finds a Henderson asked for as Hendersen", async () => {
    const found = await search("Hendersen");
    expect(found.contacts.map((contact) => contact.name)).toEqual(["Ailsa Henderson"]);
  });

  it("brings back the contact, the account, the deal and the proposal for henderson, and only this venue's", async () => {
    const found = await search("henderson");
    expect(found.contacts).toEqual([expect.objectContaining({ name: "Ailsa Henderson", accountName: "Henderson Family" })]);
    expect(found.accounts.map((row) => row.name)).toEqual(["Henderson Family"]);
    // The deal is found by its client's name, though its title does not say it.
    expect(found.deals).toEqual([expect.objectContaining({ title: "Wedding reception, 5 June", contactName: "Ailsa Henderson" })]);
    expect(found.proposals.map((row) => row.title)).toEqual(["Henderson wedding proposal"]);
  });

  it("gives a hallkeeper none of the commercial record", async () => {
    const found = await search("henderson", "hallkeeper");
    expect(found).toMatchObject({ contacts: [], accounts: [], deals: [], proposals: [] });
  });

  it("lets sales search the clients, with the commercial record, and open the desk's lists", async () => {
    const found = await search("henderson", "sales");
    expect(found.contacts.map((contact) => contact.name)).toEqual(["Ailsa Henderson"]);
    expect(found.deals).toHaveLength(1);
    for (const url of ["/clients/recent", "/clients/upcoming"]) {
      expect((await server.inject({ method: "GET", url, headers: bearer("sales") })).statusCode, url).toBe(200);
    }
  });

  it("still refuses the Clients desk to planners, clients and caterers", async () => {
    for (const role of ["planner", "client", "caterer"]) {
      for (const url of ["/clients/search?q=henderson", "/clients/recent", "/clients/upcoming",
        `/clients/${randomUUID()}/profile`, `/clients/leads/${randomUUID()}/profile`]) {
        expect((await server.inject({ method: "GET", url, headers: bearer(role) })).statusCode, `${role} ${url}`).toBe(403);
      }
    }
  });

  it("lets a platform admin search every venue", async () => {
    const found = await search("henderson", "admin", null, "admin");
    expect(found.contacts.map((row) => row.name)).toEqual(expect.arrayContaining(["Ailsa Henderson", "Morag Henderson"]));
    expect(found.proposals.map((row) => row.title)).toEqual(expect.arrayContaining(["Henderson wedding proposal", "Henderson ball proposal"]));
  });

  it("puts a name that contains the words before one that only sounds like them", async () => {
    await pool.query("INSERT INTO contacts (venue_id, name, email) VALUES ($1, 'Fiona Mcdonnell', $2)", [venueId, `fm-${venueId}@search.invalid`]);
    const found = await search("fiona mac");
    expect(found.contacts[0]?.name).toBe("Fiona MacDonald");
  });

  it("opens a contact's profile with their organisation, deals and proposals, for the commercial roles at their venue", async () => {
    const found = await search("henderson");
    const contactId = found.contacts[0]?.id ?? "";
    const open = (role: string, venue: string | null = venueId) => server.inject({
      method: "GET", url: `/clients/contacts/${contactId}/profile`, headers: bearer(role, venue),
    });
    const response = await open("sales");
    expect(response.statusCode).toBe(200);
    const profile = response.json<{ data: {
      contact: { name: string; account: { name: string } | null };
      deals: { title: string; guestCount: number | null }[];
      proposals: { title: string }[];
    } }>().data;
    expect(profile.contact).toMatchObject({ name: "Ailsa Henderson", account: { name: "Henderson Family" } });
    expect(profile.deals).toEqual([expect.objectContaining({ title: "Wedding reception, 5 June", guestCount: 160 })]);
    expect(profile.proposals.map((row) => row.title)).toEqual(["Henderson wedding proposal"]);
    // Not the commercial record's reader, and not this venue's contact.
    expect((await open("hallkeeper")).statusCode).toBe(403);
    expect((await open("staff", otherVenueId)).statusCode).toBe(404);
    expect((await server.inject({ method: "GET", url: `/clients/contacts/${randomUUID()}/profile`, headers: bearer("staff") })).statusCode).toBe(404);
  });

  // Release audit dash-commercial-7: the profile gave only the current
  // version, so the contact's timeline said a version saved since the send
  // had been sent.
  it("says which version of a proposal was sent, when a later one has been saved since", async () => {
    const contactId = (await search("henderson")).contacts[0]?.id ?? "";
    const read = async () => (await server.inject({
      method: "GET", url: `/clients/contacts/${contactId}/profile`, headers: bearer("sales"),
    })).json<{ data: {
      deals: { id: string }[];
      proposals: { title: string; currentVersion: number; sentVersion: number | null; sentAt: string | null }[];
    } }>().data;
    const dealId = (await read()).deals[0]?.id ?? "";
    await pool.query(
      `INSERT INTO proposals (venue_id, opportunity_id, title, status, current_version, sent_version, sent_at)
       VALUES ($1, $2, 'Henderson reception, changes asked', 'changes_requested', 3, 2, now())`,
      [venueId, dealId],
    );
    const asked = (await read()).proposals.find((row) => row.title === "Henderson reception, changes asked");
    expect(asked).toMatchObject({ currentVersion: 3, sentVersion: 2 });
    expect(asked?.sentAt).not.toBeNull();
  });

  it("knows a won deal as won once it is archived, from the move that archived it", async () => {
    // A venue of its own, so no other case's deals are counted here.
    const wonVenue = randomUUID();
    const db = drizzle(pool, { schema });
    await db.insert(schema.venues).values({ id: wonVenue, name: "Won venue", slug: wonVenue, address: "Test only" });
    const [una] = await db.insert(schema.contacts).values({ venueId: wonVenue, name: "Una Stewart" }).returning();
    const deal = async (title: string, stage: string, value: number, moves: readonly (readonly [from: string, to: string])[]): Promise<void> => {
      const [made] = await db.insert(schema.opportunities).values({
        venueId: wonVenue, title, stage, primaryContactId: una?.id, estimatedValueMinor: value,
      }).returning();
      let minute = 0;
      for (const [from, to] of moves) {
        minute += 1;
        await pool.query(
          "INSERT INTO opportunity_status_history (opportunity_id, from_stage, to_stage, created_at) VALUES ($1, $2, $3, $4)",
          [made?.id, from, to, new Date(Date.UTC(2026, 8, 1, 9, minute))],
        );
      }
    };
    await deal("Won, then archived", "archived", 400_000, [["proposal_sent", "won"], ["won", "archived"]]);
    await deal("Lost, then archived", "archived", 50_000, [["proposal_sent", "lost"], ["lost", "archived"]]);
    await deal("Won, still open on the board", "won", 100_000, [["negotiation", "won"]]);
    await deal("Moved out of won, then archived", "archived", 70_000, [["proposal_sent", "won"], ["won", "negotiation"], ["negotiation", "archived"]]);
    await deal("Archived with no moves on record", "archived", 30_000, []);

    const response = await server.inject({
      method: "GET", url: `/clients/contacts/${una?.id ?? ""}/profile`, headers: bearer("sales", wonVenue),
    });
    expect(response.statusCode).toBe(200);
    const deals = response.json<{ data: { deals: { title: string; stage: string; won?: boolean }[] } }>().data.deals;
    expect(Object.fromEntries(deals.map((row) => [row.title, row.won]))).toEqual({
      "Won, then archived": true,
      "Lost, then archived": false,
      "Won, still open on the board": true,
      "Moved out of won, then archived": false,
      "Archived with no moves on record": false,
    });
  });

  it("lists the clients whose events come next, soonest first, each guest with their own lead", async () => {
    const [room] = await pool.query<{ id: string }>(
      "INSERT INTO spaces (venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline) VALUES ($1, 'Room', $2, 10, 10, 3, '[]') RETURNING id",
      [venueId, `room-${venueId}`],
    ).then((result) => result.rows);
    const today = await pool.query<{ day: string }>("SELECT to_char((now() AT TIME ZONE 'Europe/London')::date, 'YYYY-MM-DD') AS day");
    const day = today.rows[0]?.day ?? "";
    const shift = (days: number): string => {
      const date = new Date(`${day}T12:00:00Z`);
      date.setUTCDate(date.getUTCDate() + days);
      return date.toISOString().slice(0, 10);
    };
    const email = `guest-${venueId}@search.invalid`;
    await pool.query("INSERT INTO guest_leads (email, name) VALUES ($1, 'Kirsty Guest')", [email]);
    const enquiry = async (name: string, preferred: string, state = "submitted"): Promise<void> => {
      await pool.query(
        "INSERT INTO enquiries (venue_id, space_id, name, email, guest_email, guest_name, preferred_date, state) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)",
        [venueId, room?.id, name, email, email, name, preferred, state],
      );
    };
    await enquiry("In a month", shift(30));
    await enquiry("Today", shift(0));
    await enquiry("Yesterday", shift(-1));
    await enquiry("Declined", shift(5), "rejected");
    await enquiry("Two years off", shift(800));
    const response = await server.inject({ method: "GET", url: "/clients/upcoming", headers: bearer("staff") });
    expect(response.statusCode).toBe(200);
    const rows = response.json<{ data: { guestName: string; leadId: string | null }[] }>().data;
    expect(rows.map((row) => row.guestName)).toEqual(["Today", "In a month"]);
    const lead = await pool.query<{ id: string }>("SELECT id FROM guest_leads WHERE email = $1", [email]);
    expect(rows.every((row) => row.leadId === lead.rows[0]?.id)).toBe(true);
    // Sales opens that lead's profile, as the desk's upcoming list links to it.
    const leadProfile = await server.inject({
      method: "GET", url: `/clients/leads/${lead.rows[0]?.id ?? ""}/profile`, headers: bearer("sales"),
    });
    expect(leadProfile.statusCode).toBe(200);
    // Another venue's staff see none of them.
    const other = await server.inject({ method: "GET", url: "/clients/upcoming", headers: bearer("staff", otherVenueId) });
    expect(other.json<{ data: unknown[] }>().data).toEqual([]);
  });

  /** A venue and a room of its own, so no other case's enquiries are among
   *  these: a wedding, and an enquiry that names no occasion; and since then,
   *  for a nearer day, twenty-two requests that ask to book nothing. */
  async function venueAskedForAccess(): Promise<{ readonly venue: string; readonly requests: readonly string[] }> {
    const venue = randomUUID();
    await drizzle(pool, { schema }).insert(schema.venues).values({ id: venue, name: "Asked for access", slug: venue, address: "Test only" });
    const [room] = await pool.query<{ id: string }>(
      "INSERT INTO spaces (venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline) VALUES ($1, 'Room', $2, 10, 10, 3, '[]') RETURNING id",
      [venue, `room-${venue}`],
    ).then((result) => result.rows);
    const enquiry = async (name: string, type: string | null, madeDaysAgo: number, inDays: number): Promise<void> => {
      const email = `${randomUUID()}@example.test`;
      await pool.query(
        `INSERT INTO enquiries (venue_id, space_id, name, email, guest_email, guest_name, event_type, state, created_at, preferred_date)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'submitted', now() - make_interval(days => $8), (now() AT TIME ZONE 'Europe/London')::date + $9::int)`,
        [venue, room?.id, name, email, email, name, type, madeDaysAgo, inDays],
      );
    };
    await enquiry("The wedding", "wedding", 2, 21);
    await enquiry("No occasion named", null, 3, 28);
    const requests: string[] = [];
    // The last is stored with spaces round it, and is an access request all the same.
    for (const type of [...Array.from({ length: 20 }, () => "venue-access"), "venue-enquiry", " venue-access "]) {
      const name = `Request ${String(requests.length + 1)} of ${venue}`;
      await enquiry(name, type, 0, 5);
      requests.push(name);
    }
    return { venue, requests };
  }

  async function namesOn(url: string, headers: { authorization: string }): Promise<string[]> {
    const response = await server.inject({ method: "GET", url, headers });
    expect(response.statusCode, url).toBe(200);
    return response.json<{ data: { guestName: string }[] }>().data.map((row) => row.guestName);
  }

  it("lists nobody who only asked for access or about Venviewer, and lets none of them push a client off", async () => {
    const { venue } = await venueAskedForAccess();
    expect(await namesOn("/clients/recent", bearer("staff", venue))).toEqual(["The wedding", "No occasion named"]);
    expect(await namesOn("/clients/upcoming", bearer("staff", venue))).toEqual(["The wedding", "No occasion named"]);
  });

  it("lists the same for a platform admin", async () => {
    const { requests } = await venueAskedForAccess();
    expect(requests).toHaveLength(22);
    // Every venue's rows are here, the case before's requests among them, and
    // those stand first in what is coming up: no request of either is listed.
    for (const url of ["/clients/recent", "/clients/upcoming"]) {
      const names = await namesOn(url, bearer("staff", null, "admin"));
      expect(names.filter((name) => /^Request \d+ of /u.test(name)), url).toEqual([]);
    }
  });

  it("takes the query's own wildcards literally", async () => {
    const found = await search("%%");
    expect(found.contacts).toEqual([]);
    expect(found.accounts).toEqual([]);
  });

  it("counts each person's own layouts and enquiries, and each layout's own objects", async () => {
    // A correlated count names its outer row in full: a bare "id" or "email"
    // inside the subquery is the counted table's own column (VENVIEWER-API-1).
    const db = drizzle(pool, { schema });
    const [room] = await db.insert(schema.spaces).values({
      venueId, name: "Counting room", slug: `counting-${randomUUID()}`, widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: [],
    }).returning({ id: schema.spaces.id });
    const spaceId = room?.id ?? "";
    const kirsty = randomUUID();
    const ewan = randomUUID();
    await db.insert(schema.users).values([
      { id: kirsty, email: `kirsty-${kirsty}@search.invalid`, name: "Kirsty Tallyman", role: "client" },
      { id: ewan, email: `ewan-${ewan}@search.invalid`, name: "Ewan Tallyman", role: "client" },
    ]);
    const layout = async (userId: string, objects: number): Promise<string> => {
      const [row] = await db.insert(schema.configurations).values({
        venueId, spaceId, userId, name: `Layout ${randomUUID().slice(0, 8)}`, layoutStyle: "custom",
      }).returning({ id: schema.configurations.id });
      const id = row?.id ?? "";
      for (let index = 0; index < objects; index++) {
        await db.insert(schema.placedObjects).values({
          configurationId: id, assetDefinitionId: CHAIR, positionX: String(index), positionY: "0", positionZ: "0",
          sortOrder: index, coordinateWriteToken: randomUUID(),
        });
      }
      return id;
    };
    const kirstyFirst = await layout(kirsty, 3);
    const kirstySecond = await layout(kirsty, 0);
    await layout(ewan, 1);
    const enquiry = (email: string, userId: string | null): Promise<unknown> => pool.query(
      "INSERT INTO enquiries (venue_id, space_id, user_id, name, email, guest_email, state) VALUES ($1, $2, $3, 'Counted', $4, $5, 'submitted')",
      [venueId, spaceId, userId, email, userId === null ? email : null],
    );
    await enquiry(`kirsty-${kirsty}@search.invalid`, kirsty);
    const morven = `morven-${randomUUID()}@search.invalid`;
    const callum = `callum-${randomUUID()}@search.invalid`;
    await pool.query("INSERT INTO guest_leads (email, name) VALUES ($1, 'Morven Tallyman'), ($2, 'Callum Tallyman')", [morven, callum]);
    await enquiry(morven, null);
    await enquiry(morven, null);
    await enquiry(callum, null);

    const found = await search("tallyman");
    const people = (found.users as readonly { id: string; configurationCount: number; enquiryCount: number }[])
      .map(({ id, configurationCount, enquiryCount }) => ({ id, configurationCount, enquiryCount }));
    expect(people).toEqual(expect.arrayContaining([
      { id: kirsty, configurationCount: 2, enquiryCount: 1 },
      { id: ewan, configurationCount: 1, enquiryCount: 0 },
    ]));
    const leads = (found.guestLeads as readonly { email: string; enquiryCount: number }[])
      .map(({ email, enquiryCount }) => ({ email, enquiryCount }));
    expect(leads).toEqual(expect.arrayContaining([{ email: morven, enquiryCount: 2 }, { email: callum, enquiryCount: 1 }]));

    const profile = await server.inject({ method: "GET", url: `/clients/${kirsty}/profile`, headers: bearer("staff") });
    expect(profile.statusCode).toBe(200);
    const layouts = profile.json<{ data: { configurations: { id: string; objectCount: number }[] } }>().data.configurations
      .map(({ id, objectCount }) => ({ id, objectCount }));
    expect(layouts).toEqual(expect.arrayContaining([{ id: kirstyFirst, objectCount: 3 }, { id: kirstySecond, objectCount: 0 }]));
  });
  it("says of each layout whether the planner opens it for whoever searched", async () => {
    const db = drizzle(pool, { schema });
    const spaceId = await seedRoom();
    const word = `Opening${randomUUID().slice(0, 8)}`;
    const client = randomUUID();
    const seller = randomUUID();
    await db.insert(schema.users).values([
      { id: client, email: `client-${client}@search.invalid`, name: "Rhona Keir", role: "client" },
      { id: seller, email: `seller-${seller}@search.invalid`, name: "Isla Muir", role: "sales", venueId },
    ]);
    const made = await db.insert(schema.configurations).values([
      { venueId, spaceId, userId: client, name: `${word} claimed`, layoutStyle: "custom" },
      { venueId, spaceId, userId: seller, name: `${word} own`, layoutStyle: "custom" },
      { venueId, spaceId, userId: null, name: `${word} guest`, layoutStyle: "custom", isPublicPreview: true },
      { venueId, spaceId, userId: null, name: `${word} nobody`, layoutStyle: "custom" },
    ]).returning({ id: schema.configurations.id, name: schema.configurations.name });
    expect(made).toHaveLength(4);

    const app = Fastify();
    await app.register(configurationRoutes, { db, prefix: "/configurations" });
    await app.register(publicConfigRoutes, { db, prefix: "/public" });
    await app.ready();
    try {
      const asked = async (id: string, role: string, venue: string | null, platformRole: "none" | "admin" = "none") => {
        const headers = { authorization: `Bearer ${JSON.stringify({ id, email: "search@clients.invalid", role, platformRole, venueId: venue })}` };
        const response = await server.inject({ method: "GET", url: `/clients/search?q=${word}`, headers });
        expect(response.statusCode, response.body).toBe(200);
        const layouts = response.json<{ data: { configurations: { id: string; name: string; opens: boolean }[] } }>().data.configurations;
        // What the search says is what the planner's own two reads then do.
        for (const layout of layouts) {
          const own = await app.inject({ method: "GET", url: `/configurations/${layout.id}`, headers });
          const asGuest = await app.inject({ method: "GET", url: `/public/configurations/${layout.id}` });
          expect(layout.opens, `${role} ${layout.name}: ${String(own.statusCode)}, ${String(asGuest.statusCode)}`)
            .toBe(own.statusCode === 200 || asGuest.statusCode === 200);
        }
        return Object.fromEntries(layouts.map((layout): [string, boolean] => [layout.name.slice(word.length + 1), layout.opens]));
      };
      expect(await asked(seller, "sales", venueId)).toEqual({ claimed: false, own: true, guest: true, nobody: false });
      expect(await asked(randomUUID(), "sales", venueId)).toEqual({ claimed: false, own: false, guest: true, nobody: false });
      const every = { claimed: true, own: true, guest: true, nobody: true };
      for (const role of ["hallkeeper", "staff", "manager", "admin"]) expect(await asked(randomUUID(), role, venueId), role).toEqual(every);
      expect(await asked(randomUUID(), "client", null, "admin")).toEqual(every);
    } finally {
      await app.close();
    }
  });
  async function seedRoom(venue: string = venueId): Promise<string> {
    const db = drizzle(pool, { schema });
    const [room] = await db.insert(schema.spaces).values({
      venueId: venue, name: "Phone room", slug: `phone-${randomUUID()}`, widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: [],
    }).returning({ id: schema.spaces.id });
    if (room === undefined) throw new Error("No room");
    return room.id;
  }

  it("finds a person by their phone however it was typed", async () => {
    const db = drizzle(pool, { schema });
    const spaceId = await seedRoom();
    // A People Book person holds a phone point, stored normalised.
    const [shona] = await db.insert(schema.contacts).values({ venueId, name: "Shona Callwell", phone: "07700900456" }).returning();
    if (shona === undefined) throw new Error("No person");
    await db.insert(schema.contactPoints).values({
      venueId, contactId: shona.id, kind: "phone", value: "07700900456", displayValue: "07700 900456", isPrimary: true,
    });
    // A signed-in client and a guest lead keep the number as they typed it,
    // here in its international forms, found by the national one.
    const gregor = randomUUID();
    await db.insert(schema.users).values({ id: gregor, email: `gregor-${gregor}@search.invalid`, name: "Gregor Callwell", phone: "+ 44 7700 900457", role: "client" });
    await pool.query(
      "INSERT INTO enquiries (venue_id, space_id, user_id, name, email, state) VALUES ($1, $2, $3, 'Gregor Callwell', $4, 'submitted')",
      [venueId, spaceId, gregor, `gregor-${gregor}@search.invalid`],
    );
    const leadEmail = `catriona-${randomUUID()}@search.invalid`;
    const { rows: [asked] } = await pool.query<{ id: string }>(
      "INSERT INTO enquiries (venue_id, space_id, name, email, guest_email, state) VALUES ($1, $2, 'Catriona Callwell', $3, $4, 'submitted') RETURNING id",
      [venueId, spaceId, leadEmail, leadEmail],
    );
    await pool.query("INSERT INTO guest_leads (email, phone, name, first_enquiry_id) VALUES ($1, '0044 7700 900458', 'Catriona Callwell', $2)",
      [leadEmail, asked?.id]);

    expect((await search("07700 900456")).contacts.map((row) => row.name)).toEqual(["Shona Callwell"]);
    expect((await search("+447700900456")).contacts.map((row) => row.name)).toEqual(["Shona Callwell"]);
    const user = await search("07700 900457");
    expect((user.users as readonly { id: string }[]).map((row) => row.id)).toEqual([gregor]);
    const lead = await search("07700 900458");
    expect((lead.guestLeads as readonly { email: string }[]).map((row) => row.email)).toEqual([leadEmail]);
    // A hallkeeper finds the user by phone, never the People Book.
    expect((await search("07700 900456", "hallkeeper")).contacts).toEqual([]);
    expect(((await search("07700 900457", "hallkeeper")).users as readonly { id: string }[]).map((row) => row.id)).toEqual([gregor]);
  });

  it("finds an account by its phone at its own venue only, though another venue's account has the same number", async () => {
    const db = drizzle(pool, { schema });
    // One number, as each of them typed it, on an account at each venue. An
    // account is a venue's by its enquiry there.
    const account = async (venue: string, name: string, phone: string): Promise<{ id: string; email: string }> => {
      const id = randomUUID();
      const email = `ringwell-${randomUUID()}@search.invalid`;
      await db.insert(schema.users).values({ id, email, name, phone, role: "client" });
      await pool.query(
        "INSERT INTO enquiries (venue_id, space_id, user_id, name, email, state) VALUES ($1, $2, $3, $4, $5, 'submitted')",
        [venue, await seedRoom(venue), id, name, email],
      );
      return { id, email };
    };
    const ours = await account(venueId, "Hamish Ringwell", "07700 900461");
    const theirs = await account(otherVenueId, "Rory Ringwell", "+44 7700 900461");

    const found = async (venue: string): Promise<{ ids: string[]; body: string }> => {
      const answer = await search("07700 900461", "staff", venue);
      return { ids: (answer.users as readonly { id: string }[]).map((row) => row.id), body: JSON.stringify(answer) };
    };
    const here = await found(venueId);
    const there = await found(otherVenueId);
    expect(here.ids).toEqual([ours.id]);
    expect(there.ids).toEqual([theirs.id]);
    // Nothing of the other venue's account anywhere in either answer.
    for (const text of [theirs.id, theirs.email]) expect(here.body).not.toContain(text);
    for (const text of [ours.id, ours.email]) expect(there.body).not.toContain(text);
  });

  it("finds a People Book person by their phone at their own venue only, though another venue's person has the same number", async () => {
    const db = drizzle(pool, { schema });
    // One number on a phone point at each venue, stored normalised, under two names.
    const person = async (venue: string, name: string): Promise<string> => {
      const [row] = await db.insert(schema.contacts).values({ venueId: venue, name, phone: "07700900462" }).returning({ id: schema.contacts.id });
      if (row === undefined) throw new Error("No person");
      await db.insert(schema.contactPoints).values({
        venueId: venue, contactId: row.id, kind: "phone", value: "07700900462", displayValue: "07700 900462", isPrimary: true,
      });
      return row.id;
    };
    const ours = await person(venueId, "Una Dialwell");
    const theirs = await person(otherVenueId, "Struan Tollwell");

    for (const typed of ["07700 900462", "+447700900462"]) {
      const here = await search(typed);
      const there = await search(typed, "staff", otherVenueId);
      expect(here.contacts.map((row) => row.id), typed).toEqual([ours]);
      expect(there.contacts.map((row) => row.id), typed).toEqual([theirs]);
      // Nothing of the other venue's person anywhere in either answer.
      for (const text of [theirs, "Struan Tollwell"]) expect(JSON.stringify(here), typed).not.toContain(text);
      for (const text of [ours, "Una Dialwell"]) expect(JSON.stringify(there), typed).not.toContain(text);
    }
  });

  it("lists one row for each human: the person, the account and the lead one enquiry joins", async () => {
    const db = drizzle(pool, { schema });
    const spaceId = await seedRoom();
    const islaEmail = `isla-${randomUUID()}@search.invalid`;
    const isla = randomUUID();
    await db.insert(schema.users).values({ id: isla, email: islaEmail, name: "Isla Brodiekerr", role: "client" });
    const [enquiry] = await db.insert(schema.enquiries).values({
      venueId, spaceId, userId: isla, name: "Isla Brodiekerr", email: islaEmail, guestEmail: islaEmail, state: "submitted",
    }).returning({ id: schema.enquiries.id });
    if (enquiry === undefined) throw new Error("No enquiry");
    const [lead] = await db.insert(schema.guestLeads).values({
      email: islaEmail, name: "Isla Brodiekerr", firstEnquiryId: enquiry.id, convertedToUserId: isla,
    }).returning({ id: schema.guestLeads.id });
    const [person] = await db.insert(schema.contacts).values({
      venueId, name: "Isla Brodiekerr", email: islaEmail, sourceEnquiryId: enquiry.id,
    }).returning({ id: schema.contacts.id });
    if (lead === undefined || person === undefined) throw new Error("No lead or person");
    await pool.query("UPDATE enquiries SET contact_id = $1 WHERE id = $2", [person.id, enquiry.id]);
    const [ross] = await db.insert(schema.contacts).values({ venueId, name: "Ross Brodiekerr" }).returning({ id: schema.contacts.id });
    // Another venue's person with her name and email is not her.
    await db.insert(schema.contacts).values({ venueId: otherVenueId, name: "Isla Brodiekerr", email: islaEmail });

    interface PersonRow { ref: { kind: string; id: string }; name: string | null; records: { kind: string; id: string }[] }
    const rows = async (role: string): Promise<PersonRow[]> => {
      const response = await server.inject({ method: "GET", url: "/clients/search?q=brodiekerr", headers: bearer(role) });
      expect(response.statusCode).toBe(200);
      return response.json<{ data: { people: PersonRow[] } }>().data.people;
    };
    const office = await rows("staff");
    expect(office).toHaveLength(2);
    expect(office).toEqual(expect.arrayContaining([
      expect.objectContaining({
        ref: { kind: "contact", id: person.id }, name: "Isla Brodiekerr",
        records: [{ kind: "contact", id: person.id }, { kind: "user", id: isla }, { kind: "lead", id: lead.id }],
      }),
      expect.objectContaining({ ref: { kind: "contact", id: ross?.id }, records: [{ kind: "contact", id: ross?.id }] }),
    ]));
    // A hallkeeper: the same human as one row, opened on the account, with no People Book.
    expect(await rows("hallkeeper")).toEqual([
      expect.objectContaining({ ref: { kind: "user", id: isla }, records: [{ kind: "user", id: isla }, { kind: "lead", id: lead.id }] }),
    ]);
  });

  it("names a row by the account's own name, and opens it on the person, when the phone matched the account alone", async () => {
    const db = drizzle(pool, { schema });
    const spaceId = await seedRoom();
    const account = randomUUID();
    await db.insert(schema.users).values({
      id: account, email: `${account}@search.invalid`, name: "Morven Phonecall", phone: "07700 900777", role: "client",
    });
    // The People Book person her enquiry is linked to holds no phone point.
    const [person] = await db.insert(schema.contacts).values({ venueId, name: "Morven Phonecall" }).returning({ id: schema.contacts.id });
    await pool.query(
      "INSERT INTO enquiries (venue_id, space_id, user_id, contact_id, name, email, state) VALUES ($1, $2, $3, $4, 'Morven Phonecall', $5, 'submitted')",
      [venueId, spaceId, account, person?.id, `${account}@search.invalid`],
    );
    const response = await server.inject({ method: "GET", url: `/clients/search?q=${encodeURIComponent("07700 900777")}`, headers: bearer("staff") });
    expect(response.statusCode).toBe(200);
    const people = response.json<{ data: { people: { ref: { kind: string; id: string }; name: string | null }[] } }>().data.people;
    expect(people).toEqual([expect.objectContaining({ ref: { kind: "contact", id: person?.id }, name: "Morven Phonecall" })]);
  });

  /** One client in full: an account, the enquiry it sent, the lead of that enquiry and the person it is filed under. */
  async function client(name: string): Promise<{ readonly spaceId: string; readonly user: string; readonly contact: string }> {
    const id = async (text: string, values: readonly unknown[]): Promise<string> => {
      const [row] = (await pool.query<{ id: string }>(text, [...values])).rows;
      if (row === undefined) throw new Error("The fixture wrote no row");
      return row.id;
    };
    const email = `${randomUUID()}@search.invalid`;
    const spaceId = await id(
      "INSERT INTO spaces (venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline) VALUES ($1, 'TEST ONLY room', $2, 10, 10, 3, '[]') RETURNING id",
      [venueId, randomUUID()],
    );
    const user = await id("INSERT INTO users (email, name, role) VALUES ($1, $2, 'client') RETURNING id", [email, name]);
    const contact = await id("INSERT INTO contacts (venue_id, name, email) VALUES ($1, $2, $3) RETURNING id", [venueId, name, email]);
    const enquiry = await id(
      "INSERT INTO enquiries (venue_id, space_id, user_id, contact_id, name, email, guest_email, state) VALUES ($1, $2, $3, $4, $5, $6::text, $6::text, 'submitted') RETURNING id",
      [venueId, spaceId, user, contact, name, email],
    );
    await pool.query("INSERT INTO guest_leads (email, name, first_enquiry_id, converted_to_user_id) VALUES ($1, $2, $3, $4)", [email, name, enquiry, user]);
    return { spaceId, user, contact };
  }

  async function counted(q: string): Promise<{ readonly found: Found; readonly questions: readonly string[] }> {
    sent.length = 0;
    const found = await search(q);
    return { found, questions: [...sent] };
  }

  it("asks the database as many questions for twelve people as for one, and two fewer when nobody is found", async () => {
    await client("Ishbel Quernstone");
    for (let n = 0; n < 12; n += 1) await client(`Marsaili Thornquist ${String(n)}`);

    const nobody = await counted("zzqxv");
    expect(nobody.found.people).toEqual([]);
    // Begin, the seven lists, commit.
    expect(nobody.questions).toEqual([expect.stringMatching(/^begin /u), expect.stringMatching(/ AS "users", .* AS "proposals"$/su), "commit"]);

    const one = await counted("quernstone");
    expect(one.found.people.map((person) => person.records.length)).toEqual([3]);
    const twelve = await counted("thornquist");
    expect(twelve.found.people.map((person) => person.records.length)).toEqual(Array.from({ length: 12 }, () => 3));
    // And between them: what those found stand on, and the enquiries that name them, which lead to nobody else.
    expect([one.questions.length, twelve.questions.length]).toEqual([5, 5]);
  });

  it("asks one question more for each step further along a person's links", async () => {
    // The lead carries the name. Its account goes by another, and enquired again, signed in, which the office filed under a person.
    const { spaceId, user, contact } = await client("Eilidh Farquarson");
    await pool.query("UPDATE users SET name = 'E. F.' WHERE id = $1", [user]);
    await pool.query("UPDATE contacts SET name = 'Nobody Yet' WHERE id = $1", [contact]);
    await pool.query("UPDATE enquiries SET user_id = NULL, contact_id = NULL WHERE user_id = $1", [user]);
    await pool.query(
      "INSERT INTO enquiries (venue_id, space_id, user_id, contact_id, name, email, state) VALUES ($1, $2, $3, $4, 'E. F.', 'ef@search.invalid', 'submitted')",
      [venueId, spaceId, user, contact],
    );
    const { found, questions } = await counted("farquarson");
    expect(found.people.map((person) => person.records.map((record) => record.kind))).toEqual([["contact", "user", "lead"]]);
    // The lead's enquiry, whose lead became the account; the account's, filed under the person; the person's, and nobody new.
    expect(questions).toHaveLength(7);
  });

  it("shows the same twenty, in the same order, of more that share one name", async () => {
    const ids = Array.from({ length: 25 }, () => randomUUID()).sort();
    for (const accountId of [...ids].reverse()) {
      await pool.query("INSERT INTO client_accounts (id, venue_id, name) VALUES ($1, $2, 'Twinwell Society')", [accountId, venueId]);
    }
    const people = Array.from({ length: 25 }, () => randomUUID()).sort();
    for (const contactId of [...people].reverse()) {
      await pool.query("INSERT INTO contacts (id, venue_id, name) VALUES ($1, $2, 'Morag Twinwell')", [contactId, venueId]);
    }
    const found = await search("twinwell");
    expect(found.accounts.map((row) => row.id)).toEqual(ids.slice(0, 20));
    expect(found.contacts.map((row) => row.id)).toEqual(people.slice(0, 20));
  });

  it("never names another venue's organisation or client through a reference that points across venues", async () => {
    const db = drizzle(pool, { schema });
    // The database keys check the id alone, so a row can name another
    // venue's organisation or person; the search must not follow it there.
    const [lochside] = await db.insert(schema.clientAccounts).values({ venueId: otherVenueId, name: "Lochside Holdings" }).returning();
    const [iona] = await db.insert(schema.contacts).values({ venueId: otherVenueId, name: "Iona Lochside" }).returning();
    const [rhoda] = await db.insert(schema.contacts).values({ venueId, name: "Rhoda Quarrier", clientAccountId: lochside?.id }).returning();
    await db.insert(schema.opportunities).values({ venueId, title: "Quarrier dinner", primaryContactId: iona?.id });
    if (rhoda === undefined) throw new Error("No person");

    const found = await search("quarrier");
    expect(found.contacts).toEqual([expect.objectContaining({ name: "Rhoda Quarrier", accountName: null })]);
    expect(found.deals).toEqual([expect.objectContaining({ title: "Quarrier dinner", contactName: null })]);
    // Nor is the deal found by the other venue's person's name.
    const byTheirName = await search("lochside");
    expect(byTheirName).toMatchObject({ contacts: [], accounts: [], deals: [] });
    const profile = await server.inject({ method: "GET", url: `/clients/contacts/${rhoda.id}/profile`, headers: bearer("sales") });
    expect(profile.statusCode).toBe(200);
    expect(profile.json<{ data: { contact: { account: unknown } } }>().data.contact.account).toBeNull();
    for (const body of [JSON.stringify(found), JSON.stringify(byTheirName), profile.body]) expect(body).not.toContain("Lochside");
  });
});
