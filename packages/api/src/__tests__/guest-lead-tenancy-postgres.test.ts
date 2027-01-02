import { randomUUID } from "node:crypto";
import type { LightMyRequestResponse } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { clientRoutes } from "../routes/clients.js";
import { peopleRoutes } from "../routes/people.js";
import { publicEnquiryRoutes } from "../routes/public-enquiries.js";
import { openPeopleFixture, PLATFORM_TARGET, type PeopleFixture, type PeopleFixtureUser } from "./support/people-platform-fixture.js";

// ---------------------------------------------------------------------------
// A guest lead is read only by the venue it was given to (audit
// enquiries-crm-4).
//
// guest_leads names no venue: one row per email, written by the first public
// enquiry from that email anywhere, with the name and phone given there. The
// Clients desk admitted any venue holding an enquiry under the same email,
// then returned the whole row, so a second venue's team read the name and
// phone the guest gave only the first (the profile, the search, and the lead
// linked from Recent and Upcoming). Every read now admits a venue only when
// the row's words are exactly its own: written once, by its own enquiry, or
// from enquiries that were all its own. Anything else is read by a platform
// admin alone.
//
// The enquiries are sent through the real public route, so the leads are the
// rows its writer makes. The email service and the in-app notice are mocked,
// as in people-enquiry-link-postgres.test.ts.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

vi.mock("../services/email.js", () => ({
  sendEmail: vi.fn().mockResolvedValue(true),
  sendEmailAsync: vi.fn(),
  resolveEmailReplyTo: () => null,
}));
vi.mock("../services/commercial-notifications.js", () => ({
  notifyCommercialTeam: vi.fn().mockResolvedValue(0),
}));

interface Guest {
  readonly email: string;
  readonly name: string;
  readonly phone: string;
}

interface Lead {
  readonly id: string;
  readonly firstEnquiryId: string | null;
}

interface LeadRow {
  readonly id: string;
  readonly name: string | null;
  readonly phone: string | null;
  readonly enquiryCount: number;
}

interface EnquiryRow {
  readonly id: string;
  readonly guestName: string | null;
  readonly guestPhone: string | null;
  readonly leadId: string | null;
}

interface LeadProfile {
  readonly lead: { readonly id: string; readonly name: string | null; readonly phone: string | null };
  readonly enquiries: readonly { readonly id: string }[];
}

/** What a team is shown of one lead and one of its enquiries, through each read of guest leads. */
interface Seen {
  readonly recent: EnquiryRow | undefined;
  readonly upcoming: EnquiryRow | undefined;
  readonly search: readonly LeadRow[];
  readonly profile: LightMyRequestResponse;
}

describe.skipIf(PLATFORM_TARGET === undefined)("a guest lead and the venue it was given to, on the migrated disposable database", () => {
  let f: PeopleFixture;
  // Guest leads are not venue-scoped, so a lead's email is this run's own.
  const run = randomUUID().slice(0, 8);
  // The venue path's opt-in gate reads this; it names the fixture's venues
  // (their slug is their id) and is restored afterwards.
  const savedTwinSlugs = process.env["TWIN_PUBLIC_VENUE_SLUGS"];

  beforeAll(async () => {
    f = await openPeopleFixture(async (server, db) => {
      await server.register(publicEnquiryRoutes, { db, prefix: "/public" });
      await server.register(clientRoutes, { db, prefix: "/clients" });
      await server.register(peopleRoutes, { db, prefix: "/people" });
    });
    process.env["TWIN_PUBLIC_VENUE_SLUGS"] = `${f.venueId},${f.otherVenueId}`;
    await f.pool.query(
      `INSERT INTO spaces (venue_id, name, slug, width_m, length_m, height_m, floor_plan_outline)
       VALUES ($1, 'The Saloon', 'saloon', 10, 10, 3, '[]'), ($2, 'The Saloon', 'saloon', 10, 10, 3, '[]')`,
      [f.venueId, f.otherVenueId],
    );
  }, 120_000);

  // An erasure keeps the lead an enquiry elsewhere still uses, and records
  // itself against its actor: neither goes with the fixture's own clean-up.
  const erasedPeople: string[] = [];
  const keptLeadEmails: string[] = [];
  afterAll(async () => {
    if (savedTwinSlugs === undefined) delete process.env["TWIN_PUBLIC_VENUE_SLUGS"];
    else process.env["TWIN_PUBLIC_VENUE_SLUGS"] = savedTwinSlugs;
    if (f !== undefined) {
      await f.pool.query("DELETE FROM general_audit_log WHERE target_id = ANY($1::text[])", [erasedPeople]);
      await f.pool.query("DELETE FROM guest_leads WHERE email = ANY($1::text[])", [keptLeadEmails]);
    }
    await f?.close();
  });

  // Upcoming shows what lies between today and a year ahead: the wedding is always some months away.
  const weddingDay = new Date(Date.now() + 150 * 86_400_000).toISOString().slice(0, 10);

  /** What the website's enquiry form posts, at one of the fixture's venues. */
  async function enquire(venueId: string, guest: Guest): Promise<string> {
    const response = await f.server.inject({
      method: "POST", url: "/public/enquiries",
      payload: { venueSlug: venueId, source: "website", eventType: "wedding", eventDate: weddingDay, guestCount: 90, ...guest },
    });
    expect(response.statusCode, response.body).toBe(201);
    return response.json<{ data: { enquiryId: string } }>().data.enquiryId;
  }

  async function leadOf(email: string): Promise<Lead> {
    const { rows } = await f.pool.query<{ id: string; first_enquiry_id: string | null }>(
      "SELECT id, first_enquiry_id FROM guest_leads WHERE email = $1", [email],
    );
    const [row] = rows;
    if (rows.length !== 1 || row === undefined) throw new Error(`Expected one lead for ${email}, found ${String(rows.length)}`);
    return { id: row.id, firstEnquiryId: row.first_enquiry_id };
  }

  /** As the writer before leads were written once did: a later enquiry's words over the first's. */
  async function overwrittenByALaterEnquiry(email: string, words: Omit<Guest, "email">): Promise<void> {
    await f.pool.query(
      "UPDATE guest_leads SET name = $2, phone = $3, updated_at = created_at + interval '1 day' WHERE email = $1",
      [email, words.name, words.phone],
    );
  }

  function get(url: string, who: PeopleFixtureUser): Promise<LightMyRequestResponse> {
    return f.server.inject({ method: "GET", url, headers: f.bearer(who) });
  }

  async function data<T>(url: string, who: PeopleFixtureUser): Promise<T> {
    const response = await get(url, who);
    expect(response.statusCode, `${who} ${url}: ${response.body}`).toBe(200);
    return response.json<{ data: T }>().data;
  }

  async function seenBy(who: PeopleFixtureUser, lead: Lead, enquiryId: string, query: string): Promise<Seen> {
    const recent = (await data<EnquiryRow[]>("/clients/recent", who)).find((row) => row.id === enquiryId);
    const upcoming = (await data<EnquiryRow[]>("/clients/upcoming", who)).find((row) => row.id === enquiryId);
    const found = await data<{ guestLeads: LeadRow[] }>(`/clients/search?q=${encodeURIComponent(query)}`, who);
    return {
      recent, upcoming,
      search: found.guestLeads.filter((row) => row.id === lead.id),
      profile: await get(`/clients/leads/${lead.id}/profile`, who),
    };
  }

  it("keeps the name and phone a guest gave one venue from another venue's team, through every read", async () => {
    const jane: Guest = { email: `jane.smith-${run}@example.test`, name: "TEST ONLY Jane Smith", phone: "07700 900123" };
    const atA = await enquire(f.venueId, jane);
    const atB = await enquire(f.otherVenueId, { ...jane, name: "TEST ONLY J. Smith (Acme)", phone: "0141 496 0999" });
    const lead = await leadOf(jane.email);
    // One row, written once by the first enquiry: venue A's.
    expect(lead.firstEnquiryId).toBe(atA);

    // Venue B: its own enquiry, in the words the guest gave B, and nothing of the lead.
    const b = await seenBy("otherStaff", lead, atB, "Jane Smith");
    expect(b.recent).toMatchObject({ guestName: "TEST ONLY J. Smith (Acme)", guestPhone: "0141 496 0999", leadId: null });
    expect(b.upcoming).toMatchObject({ guestName: "TEST ONLY J. Smith (Acme)", leadId: null });
    expect(b.search).toEqual([]);
    expect(b.profile.statusCode).toBe(404);
    expect(b.profile.body).not.toContain(jane.phone);
    // Nor found by the email B already holds.
    const byEmail = await data<{ guestLeads: LeadRow[] }>(`/clients/search?q=${encodeURIComponent(jane.email)}`, "otherStaff");
    expect(byEmail.guestLeads.filter((row) => row.id === lead.id)).toEqual([]);

    // Venue A: the lead it was given, with its own enquiry alone.
    const a = await seenBy("staff", lead, atA, "Jane Smith");
    expect(a.recent).toMatchObject({ leadId: lead.id });
    expect(a.upcoming).toMatchObject({ leadId: lead.id });
    expect(a.search).toEqual([expect.objectContaining({ name: jane.name, phone: jane.phone, enquiryCount: 1 })]);
    expect(a.profile.statusCode, a.profile.body).toBe(200);
    const profile = a.profile.json<{ data: LeadProfile }>().data;
    expect(profile.lead).toMatchObject({ id: lead.id, name: jane.name, phone: jane.phone });
    expect(profile.enquiries.map((row) => row.id)).toEqual([atA]);

    // A platform admin reads every venue, as before; each enquiry links the
    // lead given to its own venue.
    expect((await get(`/clients/leads/${lead.id}/profile`, "platformAdmin")).statusCode).toBe(200);
    const everywhere = await data<EnquiryRow[]>("/clients/recent", "platformAdmin");
    expect(everywhere.find((row) => row.id === atA)?.leadId).toBe(lead.id);
    expect(everywhere.find((row) => row.id === atB)?.leadId).toBeNull();
  });

  it("shows no venue a lead from before leads were written once whose words a later enquiry elsewhere may have written", async () => {
    const morven: Guest = { email: `morven.reid-${run}@example.test`, name: "TEST ONLY Morven Reid", phone: "07700 900456" };
    const atA = await enquire(f.venueId, morven);
    const atB = await enquire(f.otherVenueId, { ...morven, name: "TEST ONLY M. Reid", phone: "0141 496 0456" });
    await overwrittenByALaterEnquiry(morven.email, { name: "TEST ONLY M. Reid", phone: "0141 496 0456" });
    const lead = await leadOf(morven.email);

    for (const [who, enquiryId] of [["staff", atA], ["otherStaff", atB]] as const) {
      const seen = await seenBy(who, lead, enquiryId, "Morven Reid");
      expect(seen.recent?.leadId, who).toBeNull();
      expect(seen.upcoming?.leadId, who).toBeNull();
      expect(seen.search, who).toEqual([]);
      expect(seen.profile.statusCode, who).toBe(404);
    }
    expect((await get(`/clients/leads/${lead.id}/profile`, "platformAdmin")).statusCode).toBe(200);
  });

  /** The People Book person a public enquiry was linked to. */
  async function personOf(enquiryId: string): Promise<string> {
    const { rows } = await f.pool.query<{ contact_id: string | null }>("SELECT contact_id FROM enquiries WHERE id = $1", [enquiryId]);
    const contactId = rows[0]?.contact_id;
    if (contactId === null || contactId === undefined) throw new Error("The public enquiry made no person");
    return contactId;
  }

  /** Venue A erases the person its enquiry made: the enquiry goes, and the
   *  lead stays while venue B's enquiry still uses the address. */
  async function eraseAtA(enquiryAtA: string, email: string, lead: Lead): Promise<void> {
    const person = await personOf(enquiryAtA);
    erasedPeople.push(person);
    keptLeadEmails.push(email);
    const erased = await f.server.inject({ method: "POST", url: `/people/${person}/erase`, headers: f.bearer("admin") });
    expect(erased.statusCode, erased.body).toBe(200);
    expect((await f.pool.query("SELECT 1 FROM enquiries WHERE id = $1", [enquiryAtA])).rowCount).toBe(0);
    expect((await leadOf(email)).id).toBe(lead.id);
  }

  it("gives the venue that remains none of the words another venue's guest gave, once that guest is erased", async () => {
    const ailsa: Guest = { email: `ailsa.ross-${run}@example.test`, name: "TEST ONLY Ailsa Ross", phone: "07700 900321" };
    const atA = await enquire(f.venueId, ailsa);
    const atB = await enquire(f.otherVenueId, { ...ailsa, name: "TEST ONLY A. Ross (Acme)", phone: "0141 496 0321" });
    const lead = await leadOf(ailsa.email);
    expect(lead.firstEnquiryId).toBe(atA);
    const theirsAtB = await personOf(atB);

    // Venue A erases the person its enquiry made. A's enquiry goes; the lead
    // stays, because venue B's enquiry still uses the address.
    await eraseAtA(atA, ailsa.email, lead);

    // Venue B reads none of what A was given, through every read: the lists,
    // the search by A's name, phone and the address, the lead's profile and
    // file, and the file of B's own person under the same address.
    const b = await seenBy("otherStaff", lead, atB, "Ailsa Ross");
    expect(b.recent).toMatchObject({ guestName: "TEST ONLY A. Ross (Acme)", leadId: null });
    expect(b.upcoming?.leadId).toBeNull();
    expect(b.search).toEqual([]);
    expect(b.profile.statusCode).toBe(404);
    const bodies: string[] = [b.profile.body];
    for (const query of ["Ailsa Ross", ailsa.phone, "+447700900321", ailsa.email]) {
      const response = await get(`/clients/search?q=${encodeURIComponent(query)}`, "otherStaff");
      expect(response.statusCode, query).toBe(200);
      bodies.push(response.body);
    }
    const leadFile = await get(`/clients/file/lead/${lead.id}`, "otherStaff");
    expect(leadFile.statusCode).toBe(404);
    bodies.push(leadFile.body);
    const ownFile = await get(`/clients/file/contact/${theirsAtB}`, "otherStaff");
    expect(ownFile.statusCode, ownFile.body).toBe(200);
    expect(ownFile.json<{ data: { entries: { id: string }[] } }>().data.entries.map((entry) => entry.id)).toEqual([atB]);
    bodies.push(ownFile.body);
    for (const body of bodies) {
      expect(body).not.toContain(ailsa.name);
      expect(body).not.toContain("900321");
      expect(body).not.toContain(lead.id);
    }
  });

  it("gives the venue that remains none of the words an erased guest wrote over its lead before leads were written once", async () => {
    const una: Guest = { email: `una.reid-${run}@example.test`, name: "TEST ONLY Una Reid", phone: "07700 900654" };
    const atB = await enquire(f.otherVenueId, { ...una, name: "TEST ONLY U. Reid (Acme)", phone: "0141 496 0654" });
    const atA = await enquire(f.venueId, una);
    // B's enquiry wrote the lead; A's later one wrote its own words over it.
    await overwrittenByALaterEnquiry(una.email, { name: una.name, phone: una.phone });
    const lead = await leadOf(una.email);
    expect(lead.firstEnquiryId).toBe(atB);
    await eraseAtA(atA, una.email, lead);

    // Every enquiry under the address is B's now, but the words are A's guest's.
    const b = await seenBy("otherStaff", lead, atB, "Una Reid");
    expect(b.recent?.leadId).toBeNull();
    expect(b.search).toEqual([]);
    expect(b.profile.statusCode).toBe(404);
    const byPhone = await get(`/clients/search?q=${encodeURIComponent(una.phone)}`, "otherStaff");
    expect(byPhone.statusCode).toBe(200);
    for (const body of [b.profile.body, byPhone.body, JSON.stringify(b.search)]) {
      expect(body).not.toContain(una.name);
      expect(body).not.toContain("900654");
    }
  });

  /** Everything venue B's team is answered about a lead that is not theirs,
   *  once venue A has erased its guest: B's own enquiry in the words B was
   *  given, no lead in the search, no profile and no file of the lead, and
   *  the file of B's own person with B's enquiry alone. Answers the bodies of
   *  every read, for the caller to say which words none of them may hold. */
  async function answeredAtB(lead: Lead, atB: string, theirsAtB: string, own: Omit<Guest, "email">, queries: readonly string[]): Promise<string[]> {
    const [query = ""] = queries;
    const b = await seenBy("otherStaff", lead, atB, query);
    expect(b.recent).toMatchObject({ guestName: own.name, guestPhone: own.phone, leadId: null });
    expect(b.search).toEqual([]);
    expect(b.profile.statusCode).toBe(404);
    const bodies: string[] = [b.profile.body, JSON.stringify(b.recent)];
    for (const typed of queries) {
      const response = await get(`/clients/search?q=${encodeURIComponent(typed)}`, "otherStaff");
      expect(response.statusCode, typed).toBe(200);
      expect(response.json<{ data: { guestLeads: LeadRow[] } }>().data.guestLeads.filter((row) => row.id === lead.id), typed).toEqual([]);
      bodies.push(response.body);
    }
    const leadFile = await get(`/clients/file/lead/${lead.id}`, "otherStaff");
    expect(leadFile.statusCode).toBe(404);
    bodies.push(leadFile.body);
    const ownFile = await get(`/clients/file/contact/${theirsAtB}`, "otherStaff");
    expect(ownFile.statusCode, ownFile.body).toBe(200);
    expect(ownFile.json<{ data: { entries: { id: string }[] } }>().data.entries.map((entry) => entry.id)).toEqual([atB]);
    bodies.push(ownFile.body);
    for (const body of bodies) expect(body).not.toContain(lead.id);
    return bodies;
  }

  it("gives the venue that remains none of the phone an erased guest wrote over its lead, though she gave both venues one name", async () => {
    const greer: Guest = { email: `greer.laidlaw-${run}@example.test`, name: "TEST ONLY Greer Laidlaw", phone: "07700 900258" };
    const atB = await enquire(f.otherVenueId, { ...greer, phone: "0141 496 0417" });
    const atA = await enquire(f.venueId, greer);
    // B's enquiry wrote the lead; A's later one wrote the phone she gave A
    // over it, under the name she gave both.
    await overwrittenByALaterEnquiry(greer.email, { name: greer.name, phone: greer.phone });
    const lead = await leadOf(greer.email);
    expect(lead.firstEnquiryId).toBe(atB);
    const theirsAtB = await personOf(atB);
    await eraseAtA(atA, greer.email, lead);

    // Every enquiry under the address is B's now and the name is one B was
    // given, but the phone is one only A was: B does not read the lead, by
    // her name, by that phone however it is typed, or by the address.
    const bodies = await answeredAtB(lead, atB, theirsAtB, { name: greer.name, phone: "0141 496 0417" },
      ["Greer Laidlaw", greer.phone, "+447700900258", greer.email]);
    for (const body of bodies) expect(body).not.toContain("900258");
  });

  it("gives the venue that remains none of the name an erased guest wrote over its lead, though she gave both venues one phone", async () => {
    const shona: Guest = { email: `shona.adair-${run}@example.test`, name: "TEST ONLY Shona Adair", phone: "07700 900147" };
    const atB = await enquire(f.otherVenueId, { ...shona, name: "TEST ONLY S. Adair (Acme)" });
    const atA = await enquire(f.venueId, shona);
    // B's enquiry wrote the lead; A's later one wrote the name she gave A
    // over it, under the phone she gave both.
    await overwrittenByALaterEnquiry(shona.email, { name: shona.name, phone: shona.phone });
    const lead = await leadOf(shona.email);
    expect(lead.firstEnquiryId).toBe(atB);
    const theirsAtB = await personOf(atB);
    await eraseAtA(atA, shona.email, lead);

    // Every enquiry under the address is B's now and the phone is one B was
    // given, but the name is one only A was: B does not read the lead, by
    // that name, by the phone however it is typed, or by the address.
    const bodies = await answeredAtB(lead, atB, theirsAtB, { name: "TEST ONLY S. Adair (Acme)", phone: shona.phone },
      ["Shona Adair", shona.phone, "+447700900147", shona.email]);
    for (const body of bodies) {
      expect(body).not.toContain(shona.name);
      expect(body).not.toContain("Shona Adair");
    }
  });

  it("still shows a venue a lead from before leads were written once when every enquiry under it was its own", async () => {
    const ewan: Guest = { email: `ewan.blair-${run}@example.test`, name: "TEST ONLY Ewan Blair", phone: "07700 900789" };
    const first = await enquire(f.venueId, ewan);
    const second = await enquire(f.venueId, { ...ewan, phone: "07700 900790" });
    await overwrittenByALaterEnquiry(ewan.email, { name: ewan.name, phone: "07700 900790" });
    const lead = await leadOf(ewan.email);

    const a = await seenBy("staff", lead, second, "Ewan Blair");
    expect(a.recent?.leadId).toBe(lead.id);
    expect(a.search).toEqual([expect.objectContaining({ phone: "07700 900790", enquiryCount: 2 })]);
    expect(a.profile.statusCode, a.profile.body).toBe(200);
    expect(a.profile.json<{ data: LeadProfile }>().data.enquiries.map((row) => row.id).sort()).toEqual([first, second].sort());
  });
});
