import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CLIENT_FILE_STATES,
  CLIENT_FILE_TYPES,
  ClientFileSchema,
  PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION,
  contractDocumentDigest,
  normaliseEmail,
  proposalVersionPayloadDigest,
  type LiveClientFile,
  type ProposalVersionPayload,
} from "@omnitwin/types";
import * as schema from "../db/schema.js";
import { clientRoutes } from "../routes/clients.js";
import { FILE_ENTRY_KINDS, linkPeople } from "../services/client-file.js";
import { contractDocument } from "../services/contracts.js";

// ---------------------------------------------------------------------------
// One person, one file (T-942), on the migrated disposable database.
//
// Morag is three records at the venue: the guest lead her public enquiry
// made, the account she signed in with and claimed it under, and the People
// Book person the office works. Opened from any of the three, her file is one
// history with every record once: both her enquiries, the deal and its note
// and follow-up, the proposal and its version, the agreement and her
// signature, the deposit and its payment, the event, its booking, the
// requests and the conversations. Each role sees what it reads on that
// record's own route and nothing more. Another venue holds a person with her
// email, and a deal and an enquiry of its own: none of it reaches her file,
// and from that venue she is not found at all.
//
// Opt-in, disposable PostgreSQL only. Never consults DATABASE_URL or .env.
// ---------------------------------------------------------------------------

const target = process.env["VENVIEWER_PLATFORM_TEST_DATABASE_URL"];
if (target !== undefined) {
  const parsed = new URL(target);
  if (parsed.protocol !== "postgresql:" || parsed.hostname !== "127.0.0.1" || parsed.port !== "55477"
    || parsed.pathname !== "/venviewer_platform_test" || parsed.search || parsed.hash) {
    throw new Error("Client file tests require the explicit disposable platform database");
  }
}

interface Entry { readonly kind: string; readonly id: string; readonly at: string; readonly summary: string; readonly route: string }
interface Ref { readonly kind: string; readonly id: string }
interface LiveFile {
  readonly status: "live";
  readonly complete: boolean;
  readonly person: { readonly name: string | null; readonly emails: string[]; readonly phones: string[]; readonly records: Ref[] };
  readonly entries: Entry[];
  readonly enquiriesElsewhere: number;
}

function only<T>(rows: readonly T[], what: string): T {
  const [row] = rows;
  if (row === undefined || rows.length !== 1) throw new Error(`Expected one ${what}`);
  return row;
}

describe.skipIf(target === undefined)("one person, one file, on the migrated disposable database", () => {
  let pool: Pool;
  let server: FastifyInstance;
  const venueId = randomUUID();
  const otherVenueId = randomUUID();
  const email = `morag-${venueId}@file.invalid`;
  const ids: Record<string, string> = {};
  function id(name: string): string {
    const value = ids[name];
    if (value === undefined) throw new Error(`No ${name} seeded`);
    return value;
  }

  function bearer(role: string, venue: string | null = venueId, platformRole: "none" | "admin" = "none"): { authorization: string } {
    return { authorization: `Bearer ${JSON.stringify({ id: randomUUID(), email: "file@clients.invalid", name: "TEST ONLY", role, platformRole, venueId: venue })}` };
  }

  async function open(ref: string, role = "staff", venue: string | null = venueId, platformRole: "none" | "admin" = "none", query = "") {
    return server.inject({ method: "GET", url: `/clients/file/${ref}${query}`, headers: bearer(role, venue, platformRole) });
  }

  async function file(ref: string, role = "staff"): Promise<LiveFile> {
    const response = await open(ref, role);
    expect(response.statusCode, `${role} ${ref}`).toBe(200);
    // Every file is a client's history: never kept by a browser or a shared cache.
    expect(response.headers["cache-control"], `${role} ${ref}`).toBe("private, no-store");
    const body = response.json<{ data: LiveFile }>().data;
    expect(body.status).toBe("live");
    return body;
  }

  beforeAll(async () => {
    if (target === undefined) throw new Error("Explicit test database required");
    pool = new Pool({ connectionString: target, application_name: `client_file_${randomUUID()}` });
    expect((await pool.query<{ name: string }>("SELECT current_database() AS name")).rows[0]?.name).toBe("venviewer_platform_test");
    const db = drizzle(pool, { schema });
    server = Fastify();
    await server.register(clientRoutes, { db, prefix: "/clients" });
    await server.ready();

    await db.insert(schema.venues).values([
      { id: venueId, name: "File venue", slug: venueId, address: "Test only" },
      { id: otherVenueId, name: "Another venue", slug: otherVenueId, address: "Test only" },
    ]);
    const room = async (venue: string): Promise<string> => only(await db.insert(schema.spaces).values({
      venueId: venue, name: "TEST ONLY room", slug: `room-${randomUUID()}`, widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: [],
    }).returning({ id: schema.spaces.id }), "room").id;
    const spaceId = await room(venueId);
    const otherSpaceId = await room(otherVenueId);
    ids["space"] = spaceId;
    ids["otherSpace"] = otherSpaceId;

    // The account she signed in with.
    ids["user"] = randomUUID();
    await db.insert(schema.users).values({ id: id("user"), email, name: "Morag Lindsay", role: "client" });

    // Her public enquiry, later claimed under her account; the lead it made;
    // the People Book person the office linked it to.
    ids["firstEnquiry"] = only(await db.insert(schema.enquiries).values({
      venueId, spaceId, userId: id("user"), name: "Morag Lindsay", email, guestEmail: email, guestPhone: "+44 7700 900123",
      guestName: "Morag Lindsay", state: "submitted", eventType: "wedding", preferredDate: "2027-06-05", estimatedGuests: 120,
      createdAt: new Date("2026-11-01T09:00:00.000Z"),
    }).returning({ id: schema.enquiries.id }), "enquiry").id;
    ids["lead"] = only(await db.insert(schema.guestLeads).values({
      email, phone: "+44 7700 900123", name: "Morag Lindsay", firstEnquiryId: id("firstEnquiry"), convertedToUserId: id("user"),
    }).returning({ id: schema.guestLeads.id }), "lead").id;
    ids["contact"] = only(await db.insert(schema.contacts).values({
      venueId, name: "Morag Lindsay", email, phone: "07700900123", sourceEnquiryId: id("firstEnquiry"),
    }).returning({ id: schema.contacts.id }), "person").id;
    await db.insert(schema.contactPoints).values([
      { venueId, contactId: id("contact"), kind: "email", value: email, displayValue: email, isPrimary: true },
      { venueId, contactId: id("contact"), kind: "phone", value: "07700900123", displayValue: "07700 900123", isPrimary: true },
    ]);
    await pool.query("UPDATE enquiries SET contact_id = $1 WHERE id = $2", [id("contact"), id("firstEnquiry")]);
    // A second enquiry, made signed in: reached through her account alone.
    ids["secondEnquiry"] = only(await db.insert(schema.enquiries).values({
      venueId, spaceId, userId: id("user"), name: "Morag Lindsay", email, state: "draft", eventType: "dinner",
      createdAt: new Date("2026-11-20T09:00:00.000Z"),
    }).returning({ id: schema.enquiries.id }), "second enquiry").id;

    // A call the office logged against the person alone: reached through the
    // People Book, though a hallkeeper may not read the book itself.
    ids["thirdEnquiry"] = only(await db.insert(schema.enquiries).values({
      venueId, spaceId, contactId: id("contact"), name: "Morag Lindsay", email, state: "submitted", eventType: "tasting",
      createdAt: new Date("2026-11-25T09:00:00.000Z"),
    }).returning({ id: schema.enquiries.id }), "third enquiry").id;

    // The deal, its note and follow-up; the proposal and its version.
    ids["deal"] = only(await db.insert(schema.opportunities).values({
      venueId, title: "Lindsay wedding", primaryContactId: id("contact"), sourceEnquiryId: id("firstEnquiry"), stage: "proposal_sent",
      preferredDate: "2027-06-05", guestCount: 110, createdAt: new Date("2026-11-02T09:00:00.000Z"),
    }).returning({ id: schema.opportunities.id }), "deal").id;
    ids["note"] = only(await db.insert(schema.activities).values({
      venueId, opportunityId: id("deal"), type: "call", body: "Rang about the menu\nSecond line kept out", createdAt: new Date("2026-11-03T09:00:00.000Z"),
    }).returning({ id: schema.activities.id }), "note").id;
    ids["followUp"] = only(await db.insert(schema.followUpTasks).values({
      opportunityId: id("deal"), title: "Send the tasting dates", createdAt: new Date("2026-11-04T09:00:00.000Z"),
    }).returning({ id: schema.followUpTasks.id }), "follow-up").id;
    const payload: ProposalVersionPayload = {
      schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION,
      title: "Lindsay wedding",
      clientMessage: null,
      configurationId: null,
      layoutRevision: null,
      capacityNote: null,
      quote: {
        quoteId: null, currency: "GBP",
        lineItems: [{ description: "Room hire", quantity: 1, unitAmountMinor: 100_000, lineTotalMinor: 100_000 }],
        subtotalMinor: 100_000, totalMinor: 100_000,
      },
      facts: { eventDate: "2027-06-05", guestCount: 120, occasion: "wedding", roomName: "TEST ONLY room", roomSlug: "room" },
    };
    ids["proposal"] = only(await db.insert(schema.proposals).values({
      venueId, opportunityId: id("deal"), enquiryId: id("firstEnquiry"), title: "Lindsay wedding", status: "accepted",
      currentVersion: 1, sentVersion: 1, sentAt: new Date("2026-11-06T09:00:00.000Z"), createdAt: new Date("2026-11-05T09:00:00.000Z"),
    }).returning({ id: schema.proposals.id }), "proposal").id;
    ids["proposalVersion"] = only(await db.insert(schema.proposalVersions).values({
      proposalId: id("proposal"), version: 1, payload, sourceHash: proposalVersionPayloadDigest(payload),
      createdAt: new Date("2026-11-05T10:00:00.000Z"),
    }).returning({ id: schema.proposalVersions.id }), "proposal version").id;

    // The agreement she signed, and a second version whose document no longer
    // matches its hash: its own route leaves that one out, and so does her file.
    const document = contractDocument(
      { proposalTitle: "Lindsay wedding", proposalVersion: 1, proposalVersionHash: proposalVersionPayloadDigest(payload), payload,
        venue: { name: "File venue", address: "Test only" } },
      { name: "Morag Lindsay", email }, "TEST ONLY terms", 1, new Date("2026-11-07T09:00:00.000Z"),
    );
    ids["agreement"] = only(await db.insert(schema.proposalContractVersions).values({
      venueId, proposalId: id("proposal"), version: 1, proposalVersion: 1, proposalVersionHash: proposalVersionPayloadDigest(payload),
      document, documentHash: contractDocumentDigest(document), createdAt: new Date("2026-11-07T09:00:00.000Z"),
    }).returning({ id: schema.proposalContractVersions.id }), "agreement").id;
    ids["signature"] = only(await db.insert(schema.proposalContractSignatures).values({
      venueId, contractVersionId: id("agreement"), documentHash: contractDocumentDigest(document), signerName: "Morag Lindsay",
      signerEmail: email, consentStatement: "TEST ONLY I agree", signedAt: new Date("2026-11-08T09:00:00.000Z"),
    }).returning({ id: schema.proposalContractSignatures.id }), "signature").id;
    ids["brokenAgreement"] = only(await db.insert(schema.proposalContractVersions).values({
      venueId, proposalId: id("proposal"), version: 2, proposalVersion: 1, proposalVersionHash: proposalVersionPayloadDigest(payload),
      document, documentHash: "0".repeat(64), createdAt: new Date("2026-11-09T09:00:00.000Z"),
    }).returning({ id: schema.proposalContractVersions.id }), "broken agreement").id;
    // A third, which the venue wrote down as signed on paper, and took back.
    const later = contractDocument(
      { proposalTitle: "Lindsay wedding", proposalVersion: 1, proposalVersionHash: proposalVersionPayloadDigest(payload), payload,
        venue: { name: "File venue", address: "Test only" } },
      { name: "Morag Lindsay", email }, "TEST ONLY later terms", 3, new Date("2026-11-09T10:00:00.000Z"),
    );
    ids["laterAgreement"] = only(await db.insert(schema.proposalContractVersions).values({
      venueId, proposalId: id("proposal"), version: 3, proposalVersion: 1, proposalVersionHash: proposalVersionPayloadDigest(payload),
      document: later, documentHash: contractDocumentDigest(later), createdAt: new Date("2026-11-09T10:00:00.000Z"),
    }).returning({ id: schema.proposalContractVersions.id }), "later agreement").id;
    ids["recordedSignature"] = only(await db.insert(schema.proposalContractSignatures).values({
      venueId, contractVersionId: id("laterAgreement"), documentHash: contractDocumentDigest(later), signerName: "Morag Lindsay",
      given: "recorded", how: "paper", signedOn: "2026-11-09", recordedBy: id("user"), idempotencyKey: randomUUID(), signedAt: new Date("2026-11-09T11:00:00.000Z"),
    }).returning({ id: schema.proposalContractSignatures.id }), "recorded signature").id;
    await db.insert(schema.proposalContractSignatureWithdrawals).values({
      signatureId: id("recordedSignature"), contractVersionId: id("laterAgreement"), venueId, reason: "wrong_agreement", recordedBy: id("user"), idempotencyKey: randomUUID(),
    });
    ids["deposit"] = only(await db.insert(schema.proposalDepositRequests).values({
      venueId, proposalId: id("proposal"), proposalVersion: 1, proposalVersionHash: proposalVersionPayloadDigest(payload),
      basis: "amount", quoteTotalMinor: 100_000, amountMinor: 25_000, currency: "GBP", createdAt: new Date("2026-11-10T09:00:00.000Z"),
    }).returning({ id: schema.proposalDepositRequests.id }), "deposit").id;
    ids["payment"] = only(await db.insert(schema.depositPayments).values({
      venueId, depositRequestId: id("deposit"), stripeCheckoutSessionId: `cs_test_${randomUUID()}`, checkoutUrl: "https://checkout.invalid/test",
      sessionExpiresAt: new Date("2026-11-11T09:00:00.000Z"), amountMinor: 25_000, currency: "GBP", amountReceivedMinor: 25_000,
      currencyReceived: "GBP", paidAt: new Date("2026-11-10T12:00:00.000Z"),
      createdAt: new Date("2026-11-10T11:00:00.000Z"),
    }).returning({ id: schema.depositPayments.id }), "payment").id;
    // An earlier attempt reported paid with no amount: the deposit read calls
    // that a mismatch for the venue to look at, never paid, and so does the file.
    ids["unconfirmedPayment"] = only(await db.insert(schema.depositPayments).values({
      venueId, depositRequestId: id("deposit"), stripeCheckoutSessionId: `cs_test_${randomUUID()}`, checkoutUrl: "https://checkout.invalid/test",
      sessionExpiresAt: new Date("2026-11-11T09:00:00.000Z"), amountMinor: 25_000, currency: "GBP", paidAt: new Date("2026-11-10T10:30:00.000Z"),
      createdAt: new Date("2026-11-10T10:00:00.000Z"),
    }).returning({ id: schema.depositPayments.id }), "unconfirmed payment").id;

    // The venue wrote down money of its own: a bank transfer, and one it took
    // back, written down for the wrong booking.
    const recorded = async (amountMinor: number, at: string): Promise<string> => only(await db.insert(schema.payments).values({
      venueId, proposalId: id("proposal"), kind: "received", amountMinor, currency: "GBP", method: "bank_transfer", paidOn: "2026-11-11",
      reference: "TEST ONLY 1042", idempotencyKey: randomUUID(), recordedBy: id("user"), recordedAt: new Date(at),
    }).returning({ id: schema.payments.id }), "recorded payment").id;
    ids["bankTransfer"] = await recorded(75_000, "2026-11-11T10:00:00.000Z");
    ids["wrongTransfer"] = await recorded(9_900, "2026-11-11T11:00:00.000Z");
    await db.insert(schema.payments).values({
      venueId, proposalId: id("proposal"), kind: "reversal", amountMinor: 9_900, currency: "GBP", reversesId: id("wrongTransfer"), reversesKind: "received",
      reason: "wrong_booking", idempotencyKey: randomUUID(), recordedBy: id("user"), recordedAt: new Date("2026-11-11T12:00:00.000Z"),
    });

    // The event of her deal, its booking in the Diary, the requests and the
    // conversations about them.
    ids["event"] = only(await db.insert(schema.events).values({
      venueId, name: "Lindsay wedding", opportunityId: id("deal"), startsAt: new Date("2027-06-05T14:00:00.000Z"),
      createdAt: new Date("2026-11-12T09:00:00.000Z"),
    }).returning({ id: schema.events.id }), "event").id;
    ids["booking"] = only(await db.insert(schema.bookings).values({
      venueId, spaceId, eventId: id("event"), enquiryId: id("firstEnquiry"), kind: "ink", title: "Lindsay wedding",
      startsAt: new Date("2027-06-05T14:00:00.000Z"), endsAt: new Date("2027-06-05T23:00:00.000Z"), createdAt: new Date("2026-11-13T09:00:00.000Z"),
    }).returning({ id: schema.bookings.id }), "booking").id;
    const request = async (audienceRoles: string[], at: string): Promise<string> => only(await db.insert(schema.requests).values({
      venueId, bookingId: id("booking"), eventId: id("event"), roomId: spaceId, kind: "other", urgency: "routine",
      requestedByName: "TEST ONLY staff", requestedByRole: "staff", audienceRoles, idempotencyKey: randomUUID(),
      detail: "A later start", createdAt: new Date(at),
    }).returning({ id: schema.requests.id }), "request").id;
    ids["floorRequest"] = await request(["admin", "manager", "staff", "hallkeeper"], "2026-11-14T09:00:00.000Z");
    ids["adminRequest"] = await request(["admin"], "2026-11-15T09:00:00.000Z");
    ids["staffThread"] = only(await db.insert(schema.threads).values({
      venueId, audience: "staff-private", subject: "booking", bookingId: id("booking"), title: "Room turn", createdAt: new Date("2026-11-16T09:00:00.000Z"),
    }).returning({ id: schema.threads.id }), "staff thread").id;
    ids["clientThread"] = only(await db.insert(schema.threads).values({
      venueId, audience: "client-facing", subject: "event", eventId: id("event"), title: "Menu", createdAt: new Date("2026-11-17T09:00:00.000Z"),
    }).returning({ id: schema.threads.id }), "client thread").id;

    // Someone else of the same surname at the venue: a different person.
    ids["ewan"] = only(await db.insert(schema.contacts).values({
      venueId, name: "Ewan Lindsay", email: `ewan-${venueId}@file.invalid`,
    }).returning({ id: schema.contacts.id }), "Ewan").id;
    // A person merged into her, and one erased.
    ids["merged"] = only(await db.insert(schema.contacts).values({
      venueId, name: "M. Lindsay", mergedIntoId: id("contact"), deletedAt: new Date(),
    }).returning({ id: schema.contacts.id }), "merged").id;
    ids["merge"] = only((await pool.query<{ id: string }>(
      "INSERT INTO record_merges (venue_id, kind, survivor_id, merged_id, snapshot, moves) VALUES ($1, 'person', $2, $3, '{}'::jsonb, '[]'::jsonb) RETURNING id",
      [venueId, id("contact"), id("merged")],
    )).rows, "merge").id;
    ids["erased"] = only(await db.insert(schema.contacts).values({
      venueId, name: "Erased", erasedAt: new Date(), deletedAt: new Date(),
    }).returning({ id: schema.contacts.id }), "erased").id;

    // Fraser: a person made from his signed-in enquiry, which does not point
    // back at them, and a deal with that person alone.
    ids["fraser"] = randomUUID();
    await db.insert(schema.users).values({ id: id("fraser"), email: `fraser-${venueId}@file.invalid`, name: "Fraser Kerr", role: "client" });
    ids["fraserEnquiry"] = only(await db.insert(schema.enquiries).values({
      venueId, spaceId, userId: id("fraser"), name: "Fraser Kerr", email: `fraser-${venueId}@file.invalid`, state: "submitted",
    }).returning({ id: schema.enquiries.id }), "Fraser's enquiry").id;
    ids["fraserPerson"] = only(await db.insert(schema.contacts).values({
      venueId, name: "Fraser Kerr", sourceEnquiryId: id("fraserEnquiry"),
    }).returning({ id: schema.contacts.id }), "Fraser's person").id;
    ids["fraserDeal"] = only(await db.insert(schema.opportunities).values({
      venueId, title: "Kerr dinner", primaryContactId: id("fraserPerson"),
    }).returning({ id: schema.opportunities.id }), "Fraser's deal").id;
    // Kenzie's lead, given to this venue, became an account that only ever
    // dealt with another venue: that account is not this venue's to show.
    ids["kenzieUser"] = randomUUID();
    await db.insert(schema.users).values({ id: id("kenzieUser"), email: `kenzie-account-${venueId}@file.invalid`, name: "Kenzie Elsewhere", phone: "07700 900999", role: "client" });
    await db.insert(schema.enquiries).values({
      venueId: otherVenueId, spaceId: otherSpaceId, userId: id("kenzieUser"), name: "Kenzie Elsewhere", email: `kenzie-account-${venueId}@file.invalid`, state: "submitted",
    });
    const kenzieEmail = `kenzie-${venueId}@file.invalid`;
    ids["kenzieEnquiry"] = only(await db.insert(schema.enquiries).values({
      venueId, spaceId, name: "Kenzie Ross", email: kenzieEmail, guestEmail: kenzieEmail, state: "submitted",
    }).returning({ id: schema.enquiries.id }), "Kenzie's enquiry").id;
    ids["kenzieLead"] = only(await db.insert(schema.guestLeads).values({
      email: kenzieEmail, name: "Kenzie Ross", firstEnquiryId: id("kenzieEnquiry"), convertedToUserId: id("kenzieUser"),
    }).returning({ id: schema.guestLeads.id }), "Kenzie's lead").id;

    // Another venue: a person with her email, their own enquiry and deal.
    ids["otherEnquiry"] = only(await db.insert(schema.enquiries).values({
      venueId: otherVenueId, spaceId: otherSpaceId, name: "Morag Lindsay", email, guestEmail: email, state: "submitted",
    }).returning({ id: schema.enquiries.id }), "other enquiry").id;
    ids["otherContact"] = only(await db.insert(schema.contacts).values({
      venueId: otherVenueId, name: "Morag Lindsay", email, sourceEnquiryId: id("otherEnquiry"),
    }).returning({ id: schema.contacts.id }), "other person").id;
    await pool.query("UPDATE enquiries SET contact_id = $1 WHERE id = $2", [id("otherContact"), id("otherEnquiry")]);
    ids["otherDeal"] = only(await db.insert(schema.opportunities).values({
      venueId: otherVenueId, title: "Lindsay ball", primaryContactId: id("otherContact"), sourceEnquiryId: id("otherEnquiry"),
    }).returning({ id: schema.opportunities.id }), "other deal").id;
  }, 60_000);

  afterAll(async () => { await server?.close(); await pool?.end(); });

  const EVERYTHING = [
    "firstEnquiry", "secondEnquiry", "thirdEnquiry", "deal", "note", "followUp", "proposal", "proposalVersion", "agreement", "signature",
    "laterAgreement", "recordedSignature",
    "deposit", "payment", "unconfirmedPayment", "bankTransfer", "wrongTransfer", "event", "booking", "floorRequest", "staffThread", "clientThread",
  ] as const;

  function idsOf(names: readonly string[]): string[] {
    return names.map((name) => id(name)).sort();
  }

  it("opens one file from any of her three records, every record in it once, in time order", async () => {
    const files = await Promise.all([`contact/${id("contact")}`, `user/${id("user")}`, `lead/${id("lead")}`].map((ref) => file(ref)));
    for (const opened of files) {
      const entryIds = opened.entries.map((entry) => entry.id);
      expect(new Set(entryIds).size, "each record once").toBe(entryIds.length);
      expect([...entryIds].sort()).toEqual(idsOf(EVERYTHING));
      expect(opened.person.records).toEqual(expect.arrayContaining([
        { kind: "contact", id: id("contact") }, { kind: "user", id: id("user") }, { kind: "lead", id: id("lead") },
      ]));
      expect(opened.person.records).toHaveLength(3);
      expect(opened.person.name).toBe("Morag Lindsay");
      const times = opened.entries.map((entry) => entry.at);
      expect(times).toEqual([...times].sort());
    }
    expect(files[1]?.entries).toEqual(files[0]?.entries);
    expect(files[2]?.entries).toEqual(files[0]?.entries);
  });

  it("says each record in one line from what is stored, with the route that opens it", async () => {
    const entries = (await file(`contact/${id("contact")}`)).entries;
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    expect(byId.get(id("firstEnquiry"))).toMatchObject({
      kind: "enquiry", summary: "Enquiry · wedding · 2027-06-05 · 120 guests · submitted", route: `/enquiries/${id("firstEnquiry")}`,
    });
    expect(byId.get(id("note"))).toMatchObject({ kind: "deal-note", summary: "Call · Rang about the menu", route: `/opportunities/${id("deal")}` });
    expect(byId.get(id("signature"))).toMatchObject({ kind: "signature", route: `/proposals/${id("proposal")}/contract` });
    expect(byId.get(id("recordedSignature"))).toMatchObject({
      kind: "recorded-signature", summary: "Agreement recorded as signed · Morag Lindsay · version 3 · taken back", route: `/proposals/${id("proposal")}/contract`,
    });
    expect(byId.get(id("deposit"))).toMatchObject({ kind: "deposit-request", summary: "Deposit asked · £250.00" });
    expect(byId.get(id("payment"))).toMatchObject({ kind: "deposit-payment", summary: "Deposit payment · £250.00 · paid" });
    expect(byId.get(id("unconfirmedPayment"))).toMatchObject({ kind: "deposit-payment", summary: "Deposit payment · £250.00 · mismatch" });
    expect(byId.get(id("bankTransfer"))).toMatchObject({ kind: "payment", summary: "Payment recorded · £750.00", route: `/proposals/${id("proposal")}/payments` });
    expect(byId.get(id("wrongTransfer"))).toMatchObject({ kind: "payment", summary: "Payment recorded · £99.00 · taken back" });
    expect(byId.get(id("booking"))).toMatchObject({ kind: "booking", route: `/bookings/${id("booking")}` });
    expect(byId.get(id("clientThread"))).toMatchObject({ kind: "conversation", route: `/threads/${id("clientThread")}` });
    // The agreement whose document no longer matches its hash is left out, not summarised.
    expect(byId.has(id("brokenAgreement"))).toBe(false);
  });

  /** A file read against the shape both the API and the desk keep to. */
  async function read(ref: string, role = "staff"): Promise<LiveClientFile> {
    const response = await open(ref, role);
    expect(response.statusCode, `${role} ${ref}`).toBe(200);
    const parsed = ClientFileSchema.parse(response.json<{ data: unknown }>().data);
    if (parsed.status !== "live") throw new Error("Expected a live file");
    // Nothing is sent that the shape does not name.
    expect(parsed).toEqual(response.json<{ data: unknown }>().data);
    return parsed;
  }

  it("sends beside each line what its record stores: its instants, its state and its type, each one the shared lists name", async () => {
    const opened = await read(`contact/${id("contact")}`);
    // Her history has a line of every kind there is.
    expect([...new Set(opened.entries.map((entry) => entry.kind))].sort()).toEqual([...FILE_ENTRY_KINDS].sort());
    for (const kind of FILE_ENTRY_KINDS) {
      for (const entry of opened.entries.filter((candidate) => candidate.kind === kind)) {
        const states = CLIENT_FILE_STATES[kind];
        const types = CLIENT_FILE_TYPES[kind];
        // A payment on record has no state while it stands.
        if (states.length === 0 || entry.id === id("bankTransfer")) expect(entry.facts?.state, kind).toBeUndefined();
        else expect(states, kind).toContain(entry.facts?.state);
        if (types.length > 0) expect(types, kind).toContain(entry.facts?.type);
      }
    }
    const factsOf = (name: string) => opened.entries.find((entry) => entry.id === id(name))?.facts;
    expect(factsOf("firstEnquiry")).toEqual({ state: "submitted", type: "wedding", day: "2027-06-05", guests: 120, room: "TEST ONLY room" });
    expect(factsOf("deal")).toEqual({ title: "Lindsay wedding", state: "proposal_sent", won: false, day: "2027-06-05", guests: 110 });
    expect(factsOf("note")).toEqual({ type: "call", text: "Rang about the menu" });
    expect(factsOf("followUp")).toEqual({ title: "Send the tasting dates", state: "open" });
    expect(factsOf("proposal")).toEqual({ title: "Lindsay wedding", state: "accepted", sentAt: "2026-11-06T09:00:00.000Z", version: 1 });
    expect(factsOf("signature")).toEqual({ title: "Lindsay wedding", signer: "Morag Lindsay", version: 1 });
    // One of its two attempts is a mismatch, so the deposit read calls the request one, and so does this.
    expect(factsOf("deposit")).toEqual({ title: "Lindsay wedding", amountMinor: 25_000, currency: "GBP", state: "mismatch" });
    expect(factsOf("payment")).toMatchObject({ amountMinor: 25_000, currency: "GBP", state: "paid" });
    // Never its reference: that stays on the proposal.
    expect(factsOf("bankTransfer")).toEqual({
      title: "Lindsay wedding", type: "received", method: "bank_transfer", day: "2026-11-11", amountMinor: 75_000, currency: "GBP",
    });
    expect(factsOf("wrongTransfer")).toMatchObject({ state: "taken_back", amountMinor: 9_900 });
    expect(factsOf("event")).toEqual({ title: "Lindsay wedding", state: "draft", startsAt: "2027-06-05T14:00:00.000Z", eventId: id("event") });
    expect(factsOf("booking")).toEqual({
      title: "Lindsay wedding", state: "ink", type: "ink", startsAt: "2027-06-05T14:00:00.000Z", endsAt: "2027-06-05T23:00:00.000Z",
      room: "TEST ONLY room", joint: false, bookingId: id("booking"),
    });
    expect(factsOf("floorRequest")).toEqual({
      type: "other", state: "sent", text: "A later start", eventId: id("event"), bookingId: id("booking"),
    });
    expect(factsOf("clientThread")).toEqual({ title: "Menu", type: "client-facing", messages: 0, eventId: id("event") });
  });

  it("says a deposit is paid once the venue has written down the money for it, and asked for again when that is taken back", async () => {
    const db = drizzle(pool, { schema });
    const ours = await clientHere("Una", "Banktransfer");
    const offered = only(await db.insert(schema.proposals).values({
      venueId, enquiryId: ours.enquiry, title: "TEST ONLY supper", status: "accepted",
      currentVersion: 1, sentVersion: 1, sentAt: new Date("2026-11-06T09:00:00.000Z"),
    }).returning({ id: schema.proposals.id }), "proposal").id;
    const asked = only(await db.insert(schema.proposalDepositRequests).values({
      venueId, proposalId: offered, proposalVersion: 1, proposalVersionHash: "a".repeat(64), basis: "amount", quoteTotalMinor: 100_000,
      amountMinor: 25_000, currency: "GBP",
    }).returning({ id: schema.proposalDepositRequests.id }), "deposit").id;
    const standing = async (): Promise<unknown> => (await read(`contact/${ours.person}`)).entries.find((entry) => entry.id === asked)?.facts?.state;
    expect(await standing()).toBe("requested");
    const written = { venueId, proposalId: offered, amountMinor: 25_000, currency: "GBP", recordedBy: id("user") };
    const transfer = only(await db.insert(schema.payments).values({
      ...written, kind: "received", depositRequestId: asked, method: "bank_transfer", paidOn: "2026-11-11", idempotencyKey: randomUUID(),
    }).returning({ id: schema.payments.id }), "payment").id;
    expect(await standing()).toBe("paid");
    await db.insert(schema.payments).values({
      ...written, kind: "reversal", reversesId: transfer, reversesKind: "received", reason: "wrong_booking", idempotencyKey: randomUUID(),
    });
    expect(await standing()).toBe("requested");
  });

  it("says that the venue recorded an agreement as signed, how and for which day, and when that was taken back", async () => {
    const db = drizzle(pool, { schema });
    const ours = await clientHere("Peigi", "Onpaper");
    const offered = only(await db.insert(schema.proposals).values({
      venueId, enquiryId: ours.enquiry, title: "TEST ONLY supper", status: "accepted",
      currentVersion: 1, sentVersion: 1, sentAt: new Date("2026-11-06T09:00:00.000Z"),
    }).returning({ id: schema.proposals.id }), "proposal").id;
    const document = contractDocument(
      { proposalTitle: "TEST ONLY supper", proposalVersion: 1, proposalVersionHash: "a".repeat(64),
        payload: { schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION, title: "TEST ONLY supper", clientMessage: null, configurationId: null, layoutRevision: null, capacityNote: null, quote: null },
        venue: { name: "File venue", address: "Test only" } },
      { name: "Peigi Onpaper", email: null }, "TEST ONLY terms", 1, new Date("2026-11-07T09:00:00.000Z"),
    );
    const documentHash = contractDocumentDigest(document);
    const agreement = only(await db.insert(schema.proposalContractVersions).values({
      venueId, proposalId: offered, version: 1, proposalVersion: 1, proposalVersionHash: "a".repeat(64), document, documentHash,
    }).returning({ id: schema.proposalContractVersions.id }), "agreement").id;
    const signature = only(await db.insert(schema.proposalContractSignatures).values({
      venueId, contractVersionId: agreement, documentHash, signerName: "Peigi Onpaper", given: "recorded", how: "paper", signedOn: "2026-11-08",
      recordedBy: id("user"), idempotencyKey: randomUUID(),
    }).returning({ id: schema.proposalContractSignatures.id }), "signature").id;
    const line = async () => (await read(`contact/${ours.person}`)).entries.find((entry) => entry.id === signature);
    // A kind of its own: a page from before it shows the summary, and never a signature of the client's own on the link.
    expect(await line()).toMatchObject({
      kind: "recorded-signature", route: `/proposals/${offered}/contract`, summary: "Agreement recorded as signed · Peigi Onpaper · version 1",
      facts: { title: "TEST ONLY supper", signer: "Peigi Onpaper", version: 1, type: "paper", day: "2026-11-08" },
    });
    expect((await line())?.facts?.state).toBeUndefined();
    await db.insert(schema.proposalContractSignatureWithdrawals).values({
      signatureId: signature, contractVersionId: agreement, venueId, reason: "wrong_day", recordedBy: id("user"), idempotencyKey: randomUUID(),
    });
    expect(await line()).toMatchObject({ summary: "Agreement recorded as signed · Peigi Onpaper · version 1 · taken back", facts: { state: "taken_back" } });
  });

  it("sends the instant a booking begins, so one at half past midnight in summer is not read as the day before", async () => {
    const db = drizzle(pool, { schema });
    const ours = await clientHere("Ishbel", "Midsummer");
    // 00:30 on Saturday 12 June 2027 in Glasgow, an hour ahead of UTC, and
    // 00:30 on Tuesday 7 December 2027, level with it.
    const booking = async (startsAt: string, endsAt: string, title: string): Promise<string> => only(await db.insert(schema.bookings).values({
      venueId, spaceId: id("space"), kind: "viewing", title, enquiryId: ours.enquiry, startsAt: new Date(startsAt), endsAt: new Date(endsAt),
    }).returning({ id: schema.bookings.id }), title).id;
    const summer = await booking("2027-06-11T23:30:00.000Z", "2027-06-12T01:00:00.000Z", "Midsummer get-out");
    const winter = await booking("2027-12-07T00:30:00.000Z", "2027-12-07T02:00:00.000Z", "Midwinter get-out");
    const { entries } = await read(`contact/${ours.person}`);
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    expect(byId.get(summer)?.facts).toMatchObject({ startsAt: "2027-06-11T23:30:00.000Z", endsAt: "2027-06-12T01:00:00.000Z" });
    expect(byId.get(winter)?.facts).toMatchObject({ startsAt: "2027-12-07T00:30:00.000Z", endsAt: "2027-12-07T02:00:00.000Z" });
    // The line an older page shows is as it was.
    expect(byId.get(summer)?.summary).toBe("Diary · Midsummer get-out · viewing · active · 2027-06-11");
  });

  /** A deal of theirs made on 2 March 2026 and edited since, at a stage, with
   *  the moves its timeline holds, each written as the desk writes it. */
  async function dealAt(
    person: string, title: string, stage: string, moves: readonly (readonly [from: string, to: string, at: string])[],
  ): Promise<string> {
    const db = drizzle(pool, { schema });
    const deal = only(await db.insert(schema.opportunities).values({
      venueId, title, stage, primaryContactId: person,
      createdAt: new Date("2026-03-02T09:00:00.000Z"), updatedAt: new Date("2026-12-04T11:00:00.000Z"),
    }).returning({ id: schema.opportunities.id }), title).id;
    if (moves.length > 0) {
      await db.insert(schema.opportunityStatusHistory).values(
        moves.map(([fromStage, toStage, at]) => ({ opportunityId: deal, fromStage, toStage, createdAt: new Date(at) })),
      );
    }
    return deal;
  }

  /** The row that making a deal writes: from "new" to "new", which is no move. */
  const MADE = ["new", "new", "2026-03-02T09:00:00.000Z"] as const;

  it("says when a deal came to the stage it stands at, not when it was last edited", async () => {
    const ours = await clientHere("Elspeth", "Strathyre");
    const won = await dealAt(ours.person, "Strathyre wedding", "won", [MADE, ["proposal_sent", "won", "2026-11-30T16:20:00.000Z"]]);
    // Lost, taken up again, and lost once more: the day is the last one's.
    const lost = await dealAt(ours.person, "Strathyre dinner", "lost", [
      MADE, ["proposal_sent", "lost", "2026-05-11T09:05:00.000Z"], ["lost", "negotiation", "2026-06-01T10:00:00.000Z"],
      ["negotiation", "lost", "2026-07-20T13:45:00.000Z"],
    ]);
    const { entries } = await read(`contact/${ours.person}`);
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    expect(byId.get(won)).toMatchObject({
      at: "2026-03-02T09:00:00.000Z", summary: "Deal · Strathyre wedding · won",
      facts: { state: "won", won: true, stateSince: "2026-11-30T16:20:00.000Z" },
    });
    expect(byId.get(lost)).toMatchObject({
      at: "2026-03-02T09:00:00.000Z", summary: "Deal · Strathyre dinner · lost",
      facts: { state: "lost", won: false, stateSince: "2026-07-20T13:45:00.000Z" },
    });
  });

  it("says no day where the deal's timeline does not say one", async () => {
    const ours = await clientHere("Torquil", "Pitscottie");
    const deals = [
      ["won", "with only the row that made it", await dealAt(ours.person, "Pitscottie wedding", "won", [MADE])],
      ["won", "with no row at all", await dealAt(ours.person, "Pitscottie dinner", "won", [])],
      // Put back to won outside the desk, which writes no row.
      ["won", "with a newest row that went to another stage", await dealAt(ours.person, "Pitscottie ball", "won", [
        MADE, ["proposal_sent", "won", "2026-11-30T16:20:00.000Z"], ["won", "negotiation", "2026-12-01T09:00:00.000Z"],
      ])],
      // A platform administrator may take a deal back out of the archive: that is not the day it was won.
      ["won", "taken back out of the archive", await dealAt(ours.person, "Pitscottie supper", "won", [
        MADE, ["proposal_sent", "won", "2026-11-30T16:20:00.000Z"], ["won", "archived", "2026-12-01T09:00:00.000Z"], ["archived", "won", "2026-12-03T09:00:00.000Z"],
      ])],
      ["new", "still where it was made", await dealAt(ours.person, "Pitscottie lunch", "new", [MADE])],
    ] as const;
    const { entries } = await read(`contact/${ours.person}`);
    for (const [state, which, deal] of deals) {
      const facts = entries.find((entry) => entry.id === deal)?.facts;
      expect(facts, which).toMatchObject({ state });
      expect(facts, which).not.toHaveProperty("stateSince");
    }
  });

  it("names every address and number once, though each is written several ways, with their organisation and layouts, and the book's own to the commercial team alone", async () => {
    const db = drizzle(pool, { schema });
    const account = randomUUID();
    const address = `catriona-${venueId}@file.invalid`;
    await db.insert(schema.users).values({
      id: account, email: address.toUpperCase(), name: "Catriona Dunsmuir", phone: "+44 7700 900456", organizationName: "Dunsmuir Events", role: "client",
    });
    const company = only(await db.insert(schema.clientAccounts).values({ venueId, name: "Dunsmuir and Daughters" })
      .returning({ id: schema.clientAccounts.id }), "organisation").id;
    const person = only(await db.insert(schema.contacts).values({
      venueId, name: "Catriona Dunsmuir", email: address, phone: "07700900456", clientAccountId: company, roleLabel: "Mother of the bride",
    }).returning({ id: schema.contacts.id }), "Catriona").id;
    await db.insert(schema.contactPoints).values([
      { venueId, contactId: person, kind: "email", value: address, displayValue: address, isPrimary: true, createdAt: new Date("2026-11-01T09:00:00.000Z") },
      { venueId, contactId: person, kind: "email", value: `work-${address}`, displayValue: `work-${address}`, createdAt: new Date("2026-11-02T09:00:00.000Z") },
      { venueId, contactId: person, kind: "phone", value: "07700900456", displayValue: "07700 900456", isPrimary: true },
      { venueId, contactId: person, kind: "phone", value: "01415550101", displayValue: "0141 555 0101" },
    ]);
    await db.insert(schema.enquiries).values({
      venueId, spaceId: id("space"), userId: account, contactId: person, name: "Catriona Dunsmuir", email: address, state: "submitted",
    });
    const layout = async (venue: string, room: string, name: string, deletedAt: Date | null = null): Promise<string> =>
      only(await db.insert(schema.configurations).values({ venueId: venue, spaceId: room, userId: account, name, layoutStyle: "custom", deletedAt })
        .returning({ id: schema.configurations.id }), name).id;
    const theirs = await layout(venueId, id("space"), "Ceremony, theatre style");
    await layout(venueId, id("space"), "Put away", new Date());
    await layout(otherVenueId, id("otherSpace"), "Another venue's");

    const opened = await read(`contact/${person}`);
    expect(opened.person.emails).toEqual([address, `work-${address}`]);
    expect(opened.person.phones).toEqual(["07700 900456", "0141 555 0101"]);
    expect(opened.person.organisation).toBe("Dunsmuir and Daughters");
    expect(opened.person.role).toBe("Mother of the bride");
    expect(opened.layouts).toEqual([{ id: theirs, name: "Ceremony, theatre style", room: "TEST ONLY room", pieces: 0 }]);
    // From her account a hallkeeper is given the account's own words, and nothing the People Book holds.
    const response = await open(`user/${account}`, "hallkeeper");
    expect(response.statusCode).toBe(200);
    const floor = ClientFileSchema.parse(response.json<{ data: unknown }>().data);
    expect(floor).toMatchObject({
      person: { emails: [address.toUpperCase()], phones: ["+44 7700 900456"], organisation: "Dunsmuir Events", role: null },
      layouts: [{ id: theirs }],
    });
    for (const text of ["Daughters", "Mother", "work-", "555 0101", person]) expect(response.body, text).not.toContain(text);
  });

  it("names the number and the address a returning guest gave on an enquiry alone, after what the book holds, the newest first", async () => {
    const db = drizzle(pool, { schema });
    // Filing an enquiry under someone already in the book writes them no new
    // number, and the guest's record keeps the first they gave.
    const address = `rhona-${venueId}@file.invalid`;
    const enquiry = async (phone: string, createdAt: string, values: Partial<typeof schema.enquiries.$inferInsert> = {}): Promise<string> =>
      only(await db.insert(schema.enquiries).values({
        venueId, spaceId: id("space"), name: "Rhona Struan", email: address, guestEmail: address, guestName: "Rhona Struan", guestPhone: phone,
        state: "submitted", createdAt: new Date(createdAt), ...values,
      }).returning({ id: schema.enquiries.id }), "Rhona's enquiry").id;
    const first = await enquiry("07700 900441", "2026-03-01T09:00:00.000Z");
    const person = only(await db.insert(schema.contacts).values({
      venueId, name: "Rhona Struan", email: address, phone: "07700900441", sourceEnquiryId: first,
    }).returning({ id: schema.contacts.id }), "Rhona").id;
    const lead = only(await db.insert(schema.guestLeads).values({ email: address, phone: "07700 900441", name: "Rhona Struan", firstEnquiryId: first })
      .returning({ id: schema.guestLeads.id }), "Rhona's lead").id;
    await enquiry("07700 900442", "2026-05-01T09:00:00.000Z", { contactId: person });
    await enquiry("+44 7700 900443", "2026-10-01T09:00:00.000Z", { contactId: person, email: `work-${address}`, guestEmail: `work-${address}` });

    for (const [ref, role] of [[`contact/${person}`, "staff"], [`lead/${lead}`, "staff"], [`lead/${lead}`, "hallkeeper"]] as const) {
      const opened = await file(ref, role);
      expect(opened.person.emails, `${ref} ${role}`).toEqual([address, `work-${address}`]);
      expect(opened.person.phones.map((phone) => phone.replace(/\s/gu, "")), `${ref} ${role}`)
        .toEqual(["07700900441", "+447700900443", "07700900442"]);
    }
  });

  it("shows each role exactly what it reads on each record's own route", async () => {
    const commercialRecords = ["deal", "note", "followUp", "proposal", "proposalVersion", "agreement", "signature", "deposit", "payment", "unconfirmedPayment",
      "laterAgreement", "recordedSignature", "bankTransfer", "wrongTransfer"];
    const seen = async (ref: string, role: string): Promise<string[]> => (await file(ref, role)).entries.map((entry) => entry.id).sort();
    // A venue admin is in the admin-only request's audience.
    expect(await seen(`contact/${id("contact")}`, "admin")).toEqual(idsOf([...EVERYTHING, "adminRequest"]));
    expect(await seen(`contact/${id("contact")}`, "manager")).toEqual(idsOf(EVERYTHING));
    expect(await seen(`contact/${id("contact")}`, "staff")).toEqual(idsOf(EVERYTHING));
    // Sales: enquiries, the commercial record and the Diary; not the event,
    // the floor's requests or either conversation.
    expect(await seen(`contact/${id("contact")}`, "sales")).toEqual(
      idsOf(["firstEnquiry", "secondEnquiry", "thirdEnquiry", ...commercialRecords, "booking"]),
    );
    // A hallkeeper does not read the People Book, so not from a person; from
    // her account, the floor's records and none of the commercial ones.
    expect((await open(`contact/${id("contact")}`, "hallkeeper")).statusCode).toBe(403);
    const floor = await file(`user/${id("user")}`, "hallkeeper");
    expect(floor.entries.map((entry) => entry.id).sort()).toEqual(
      idsOf(["firstEnquiry", "secondEnquiry", "thirdEnquiry", "event", "booking", "floorRequest", "staffThread"]),
    );
    expect(floor.person.records.map((record) => record.kind).sort()).toEqual(["lead", "user"]);
    // A platform admin may name the venue.
    const platform = await open(`user/${id("user")}`, "admin", null, "admin", `?venueId=${venueId}`);
    expect(platform.statusCode).toBe(200);
    expect(platform.json<{ data: LiveFile }>().data.entries.map((entry) => entry.id).sort()).toEqual(idsOf([...EVERYTHING, "adminRequest"]));
    // Nobody outside the venue's team opens a file.
    for (const role of ["client", "planner", "caterer"]) {
      for (const ref of [`contact/${id("contact")}`, `user/${id("user")}`, `lead/${id("lead")}`]) {
        expect((await open(ref, role)).statusCode, `${role} ${ref}`).toBe(403);
      }
    }
  });

  it("opens a person at the one venue that holds them for a platform admin with no venue, and asks which where two do", async () => {
    const platform = (ref: string) => open(ref, "admin", null, "admin");
    for (const ref of [`contact/${id("contact")}`, `user/${id("user")}`, `lead/${id("lead")}`]) {
      const response = await platform(ref);
      expect(response.statusCode, ref).toBe(200);
      expect(response.json<{ data: LiveFile }>().data.person.name, ref).toBe("Morag Lindsay");
    }
    // An account with an enquiry at each of two venues is two venues' client.
    const db = drizzle(pool, { schema });
    const account = randomUUID();
    const address = `sorley-${venueId}@file.invalid`;
    await db.insert(schema.users).values({ id: account, email: address, name: "Sorley Bothwell", role: "client" });
    await db.insert(schema.enquiries).values([
      { venueId, spaceId: id("space"), userId: account, name: "Sorley Bothwell", email: address, state: "submitted" },
      { venueId: otherVenueId, spaceId: id("otherSpace"), userId: account, name: "Sorley Bothwell", email: address, state: "submitted" },
    ]);
    const asked = await platform(`user/${account}`);
    expect(asked.statusCode).toBe(400);
    expect(asked.json<{ code: string }>().code).toBe("VENUE_REQUIRED");
    // A test venue beside a real one is no question: the file opens at the real one, and at the test one only when no other holds the person.
    const [testVenueId, both, testOnly] = [randomUUID(), randomUUID(), randomUUID()];
    await db.insert(schema.venues).values({ id: testVenueId, name: "Marked test venue", slug: testVenueId, address: "Test only", testMailTo: "checks@example.test" });
    const [testSpace] = await db.insert(schema.spaces).values({ venueId: testVenueId, name: "TEST ONLY room", slug: `room-${testVenueId}`,
      widthM: "10", lengthM: "10", heightM: "3", floorPlanOutline: [] }).returning({ id: schema.spaces.id });
    if (testSpace === undefined) throw new Error("The test venue's room was not made.");
    for (const [user, name] of [[both, "Eilidh Both"], [testOnly, "Eilidh Test"]] as const) {
      await db.insert(schema.users).values({ id: user, email: `${user}@file.invalid`, name, role: "client" });
      await db.insert(schema.enquiries).values({ venueId: testVenueId, spaceId: testSpace.id, userId: user, name, email: `${user}@file.invalid`, state: "submitted" });
    }
    const [atTheRealOne] = await db.insert(schema.enquiries).values({ venueId, spaceId: id("space"), userId: both, name: "Eilidh Both",
      email: `${both}@file.invalid`, state: "submitted" }).returning({ id: schema.enquiries.id });
    const real = await platform(`user/${both}`);
    expect(real.statusCode, real.body).toBe(200);
    expect(real.json<{ data: LiveFile }>().data.entries.map((entry) => entry.id)).toEqual([atTheRealOne?.id]);
    expect((await platform(`user/${testOnly}`)).statusCode).toBe(200);
    // A record no venue holds is nobody's client.
    expect((await platform(`user/${randomUUID()}`)).statusCode).toBe(404);
    // Only a platform admin is given this: the venue's own admin with no venue is refused.
    expect((await open(`user/${id("user")}`, "admin", null)).statusCode).toBe(403);
  });

  it("keeps another venue's records out of her file, and her out of another venue's", async () => {
    const opened = await file(`contact/${id("contact")}`);
    const shown = new Set([...opened.entries.map((entry) => entry.id), ...opened.person.records.map((record) => record.id)]);
    for (const name of ["otherEnquiry", "otherContact", "otherDeal"]) expect(shown.has(id(name)), name).toBe(false);
    // Nor is the enquiry the other venue holds from her own address counted as one of this venue's.
    expect(opened.enquiriesElsewhere).toBe(0);
    // From the other venue she is not found: the same answer as no such record.
    for (const ref of [`contact/${id("contact")}`, `user/${id("user")}`, `lead/${id("lead")}`, `contact/${randomUUID()}`]) {
      const response = await open(ref, "staff", otherVenueId);
      expect(response.statusCode, ref).toBe(404);
      expect(response.json<{ code: string }>().code).toBe("NOT_FOUND");
    }
    // The other venue's own person with her email holds only that venue's records.
    expect((await open(`contact/${id("otherContact")}`)).statusCode).toBe(404);
    const response = await open(`contact/${id("otherContact")}`, "staff", otherVenueId);
    expect(response.statusCode).toBe(200);
    expect(response.json<{ data: LiveFile }>().data.entries.map((entry) => entry.id).sort()).toEqual([id("otherDeal"), id("otherEnquiry")].sort());
  });

  it("follows a person to the enquiry they came from, and back", async () => {
    const opened = await file(`user/${id("fraser")}`);
    expect(opened.person.records).toEqual([{ kind: "contact", id: id("fraserPerson") }, { kind: "user", id: id("fraser") }]);
    expect(opened.entries.map((entry) => entry.id).sort()).toEqual(idsOf(["fraserEnquiry", "fraserDeal"]));
    expect((await file(`contact/${id("fraserPerson")}`)).entries).toEqual(opened.entries);
  });

  it("never brings in an account that belongs to another venue, though this venue's lead became it", async () => {
    const opened = await file(`lead/${id("kenzieLead")}`);
    expect(opened.person.records).toEqual([{ kind: "lead", id: id("kenzieLead") }]);
    expect(opened.person.phones).toEqual([]);
    expect(opened.entries.map((entry) => entry.id)).toEqual([id("kenzieEnquiry")]);
  });

  it("never names that other venue's account in the search either", async () => {
    for (const query of ["Kenzie", "Kenzie Ross"]) {
      const response = await server.inject({ method: "GET", url: `/clients/search?q=${encodeURIComponent(query)}`, headers: bearer("staff") });
      expect(response.statusCode, query).toBe(200);
      const found = response.json<{ data: { guestLeads: { id: string; convertedToUserId: string | null }[] } }>().data;
      expect(found.guestLeads.map((row) => row.id), query).toEqual([id("kenzieLead")]);
      expect(found.guestLeads[0]?.convertedToUserId, query).toBeNull();
      // Nothing anywhere in the answer names the account, its phone or its address.
      expect(response.body).not.toContain(id("kenzieUser"));
      expect(response.body).not.toContain("900999");
      expect(response.body).not.toContain("kenzie-account");
    }
  });

  /** A file as the route answers it: what it lists, and every word it sent. */
  async function answered(ref: string, role = "staff"): Promise<{ opened: LiveFile; body: string }> {
    const response = await open(ref, role);
    expect(response.statusCode, `${role} ${ref}`).toBe(200);
    expect(response.headers["cache-control"], `${role} ${ref}`).toBe("private, no-store");
    return { opened:response.json<{ data: LiveFile }>().data, body: response.body };
  }

  it("shows nothing of an account that only ever dealt with another venue, though that venue holds an enquiry it sent from an address this venue's lead stands for", async () => {
    const db = drizzle(pool, { schema });
    // Eilidh enquired here as a guest, and her lead is this venue's. Under the
    // same address another venue holds an enquiry of its own, sent from an
    // account that has only ever dealt with that venue.
    const address = `eilidh-${venueId}@file.invalid`;
    const asked = only(await db.insert(schema.enquiries).values({
      venueId, spaceId: id("space"), name: "Eilidh Gatewell", email: address, guestEmail: address, guestName: "Eilidh Gatewell",
      guestPhone: "07700 900311", state: "submitted",
    }).returning({ id: schema.enquiries.id }), "Eilidh's enquiry").id;
    const lead = only(await db.insert(schema.guestLeads).values({
      email: address, phone: "07700 900311", name: "Eilidh Gatewell", firstEnquiryId: asked,
    }).returning({ id: schema.guestLeads.id }), "Eilidh's lead").id;
    const account = randomUUID();
    await db.insert(schema.users).values({
      id: account, email: `farbank-${venueId}@file.invalid`, name: "Tavish Farbank", phone: "07700 900888", role: "client",
    });
    const theirs = only(await db.insert(schema.enquiries).values({
      venueId: otherVenueId, spaceId: id("otherSpace"), userId: account, name: "Tavish Farbank", email: address, guestEmail: address,
      state: "submitted",
    }).returning({ id: schema.enquiries.id }), "the other venue's enquiry").id;
    const notThisVenues = [account, theirs, "Farbank", "farbank-", "900888"];

    // Her file is her lead and her enquiry here, in her own words.
    const { opened, body } = await answered(`lead/${lead}`);
    expect(opened.person).toEqual({
      name: "Eilidh Gatewell", emails: [address], phones: ["07700 900311"], records: [{ kind: "lead", id: lead }],
      organisation: null, role: null,
    });
    expect(opened.entries.map((entry) => entry.id)).toEqual([asked]);
    // Nothing in it names the account, its address or its phone, nor the other venue's enquiry.
    for (const text of notThisVenues) expect(body, text).not.toContain(text);

    // The search lists her as her lead alone, and names nothing of the account either.
    const response = await server.inject({ method: "GET", url: "/clients/search?q=gatewell", headers: bearer("staff") });
    expect(response.statusCode).toBe(200);
    const people = response.json<{ data: { people: { ref: Ref; records: Ref[] }[] } }>().data.people;
    expect(people.map((row) => ({ ref: row.ref, records: row.records }))).toEqual([
      { ref: { kind: "lead", id: lead }, records: [{ kind: "lead", id: lead }] },
    ]);
    for (const text of notThisVenues) expect(response.body, text).not.toContain(text);
  });

  /** A People Book person of this venue, with an enquiry filed under them and a deal of their own. */
  async function clientHere(first: string, surname: string): Promise<{ person: string; enquiry: string; deal: string }> {
    const db = drizzle(pool, { schema });
    const name = `${first} ${surname}`;
    const address = `${first.toLowerCase()}-${venueId}@file.invalid`;
    const person = only(await db.insert(schema.contacts).values({ venueId, name, email: address })
      .returning({ id: schema.contacts.id }), name).id;
    const enquiry = only(await db.insert(schema.enquiries).values({
      venueId, spaceId: id("space"), contactId: person, name, email: address, state: "submitted",
    }).returning({ id: schema.enquiries.id }), `${name}'s enquiry`).id;
    const deal = only(await db.insert(schema.opportunities).values({
      venueId, title: `${surname} supper`, primaryContactId: person, sourceEnquiryId: enquiry,
    }).returning({ id: schema.opportunities.id }), `${name}'s deal`).id;
    return { person, enquiry, deal };
  }

  it("lists no deal of another venue that names this venue's person or their enquiry, nor its notes or follow-ups", async () => {
    const db = drizzle(pool, { schema });
    const ours = await clientHere("Greer", "Tallowmere");
    // The database checks each of these references by its id alone, so a deal
    // at another venue can name this venue's person as its client, or this
    // venue's enquiry as where it came from.
    const withHer = only(await db.insert(schema.opportunities).values({
      venueId: otherVenueId, title: "Harbourside banquet", primaryContactId: ours.person,
    }).returning({ id: schema.opportunities.id }), "another venue's deal with her").id;
    const note = only(await db.insert(schema.activities).values({ venueId: otherVenueId, opportunityId: withHer, type: "call", body: "Harbourside rang about parking" })
      .returning({ id: schema.activities.id }), "its note").id;
    const followUp = only(await db.insert(schema.followUpTasks).values({ opportunityId: withHer, title: "Send the Harbourside menu" })
      .returning({ id: schema.followUpTasks.id }), "its follow-up").id;
    const fromHerEnquiry = only(await db.insert(schema.opportunities).values({
      venueId: otherVenueId, title: "Harbourside reception", sourceEnquiryId: ours.enquiry,
    }).returning({ id: schema.opportunities.id }), "another venue's deal from her enquiry").id;

    // Her file is her own enquiry and her own deal, and nothing of the other venue's.
    const { opened, body } = await answered(`contact/${ours.person}`, "admin");
    expect(opened.person.records).toEqual([{ kind: "contact", id: ours.person }]);
    expect(opened.entries.map((entry) => entry.id).sort()).toEqual([ours.enquiry, ours.deal].sort());
    for (const text of [withHer, note, followUp, fromHerEnquiry, "Harbourside"]) expect(body, text).not.toContain(text);
  });

  it("shows a call or a note kept on anything of hers, once, to whoever may read a thing of hers it is on, and opens it there", async () => {
    const db = drizzle(pool, { schema });
    const hers = await clientHere("Iona", "Fernbrae");
    const another = await clientHere("Catriona", "Glenmoriston");
    const account = randomUUID();
    await db.insert(schema.users).values({ id: account, email: `iona-account-${venueId}@file.invalid`, name: "Iona Fernbrae", role: "client" });
    await pool.query("UPDATE enquiries SET user_id = $1 WHERE id = $2", [account, hers.enquiry]);
    const event = only(await db.insert(schema.events).values({ venueId, name: "Fernbrae supper", opportunityId: hers.deal })
      .returning({ id: schema.events.id }), "her event").id;
    const booking = only(await db.insert(schema.bookings).values({
      venueId, spaceId: id("space"), eventId: event, enquiryId: hers.enquiry, kind: "ink", title: "Fernbrae supper",
      startsAt: new Date("2027-04-09T18:00:00.000Z"), endsAt: new Date("2027-04-09T23:00:00.000Z"),
    }).returning({ id: schema.bookings.id }), "her booking").id;
    const kept = async (on: Partial<typeof schema.activities.$inferInsert>, body: string): Promise<string> =>
      only(await db.insert(schema.activities).values({ venueId, type: "call", direction: "in", body, ...on }).returning({ id: schema.activities.id }), body).id;
    const notes = {
      person: await kept({ contactId: hers.person }, "Rang about parking\nand a second line"),
      enquiry: await kept({ enquiryId: hers.enquiry }, "Rang about the date"),
      deal: await kept({ opportunityId: hers.deal }, "Rang about the price"),
      event: await kept({ eventId: event }, "Rang about the doors"),
      booking: await kept({ bookingId: booking }, "Rang about the room"),
      // On three things of hers, still one line; on another person's enquiry and her event, hers and theirs.
      several: await kept({ contactId: hers.person, enquiryId: hers.enquiry, eventId: event }, "Rang about it all"),
      both: await kept({ eventId: event, enquiryId: another.enquiry }, "Rang for both of them"),
    };
    await kept({ contactId: another.person }, "Someone else's call");

    const linesFor = async (ref: string, role: string): Promise<Record<string, string>> => {
      const entries = (await file(ref, role)).entries.filter((entry) => entry.kind === "deal-note");
      expect(new Set(entries.map((entry) => entry.id)).size, `${role} ${ref}: each once`).toBe(entries.length);
      return Object.fromEntries(entries.map((entry) => [entry.id, `${entry.summary} > ${entry.route}`]));
    };
    const inOffice = {
      [notes.person]: `Call · Rang about parking > /people/${hers.person}`,
      [notes.enquiry]: `Call · Rang about the date > /enquiries/${hers.enquiry}`,
      [notes.deal]: `Call · Rang about the price > /opportunities/${hers.deal}`,
      [notes.several]: `Call · Rang about it all > /enquiries/${hers.enquiry}`,
    };
    const onTheFloor = {
      [notes.event]: `Call · Rang about the doors > /events/${event}`,
      [notes.booking]: `Call · Rang about the room > /bookings/${booking}`,
      [notes.both]: `Call · Rang for both of them > /events/${event}`,
    };
    for (const role of ["admin", "manager", "staff"]) {
      expect(await linesFor(`contact/${hers.person}`, role), role).toEqual({ ...inOffice, ...onTheFloor });
    }
    // Sales reads what the office works, and nothing written on the event or the booking alone.
    expect(await linesFor(`contact/${hers.person}`, "sales")).toEqual(inOffice);
    // A hallkeeper reads the event's and the booking's, from her account, and is sent to them, not to her enquiry.
    expect(await linesFor(`user/${account}`, "hallkeeper")).toEqual({ ...onTheFloor, [notes.several]: `Call · Rang about it all > /events/${event}` });
    // The other person's file has the one written for both, opened from their own enquiry.
    expect((await linesFor(`contact/${another.person}`, "staff"))[notes.both]).toBe(`Call · Rang for both of them > /enquiries/${another.enquiry}`);
  });

  it("shows an event that only her enquiry points at, with its booking and the notes on it, and not once somebody else's enquiry points at it too", async () => {
    const db = drizzle(pool, { schema });
    const hers = await clientHere("Senga", "Auchterlonie");
    const his = await clientHere("Ruaridh", "Balquhidder");
    const event = only(await db.insert(schema.events).values({ venueId, name: "Auchterlonie supper" }).returning({ id: schema.events.id }), "event").id;
    const booking = only(await db.insert(schema.bookings).values({
      venueId, spaceId: id("space"), eventId: event, kind: "ink", title: "Auchterlonie supper",
      startsAt: new Date("2027-04-16T18:00:00.000Z"), endsAt: new Date("2027-04-16T23:00:00.000Z"),
    }).returning({ id: schema.bookings.id }), "booking").id;
    const note = only(await db.insert(schema.activities).values({ venueId, eventId: event, body: "They want the side door" })
      .returning({ id: schema.activities.id }), "note").id;
    const shown = async (person: string): Promise<string[]> =>
      (await file(`contact/${person}`)).entries.map((entry) => entry.id).filter((entry) => [event, booking, note].includes(entry)).sort();
    expect(await shown(hers.person)).toEqual([]);

    await db.update(schema.enquiries).set({ eventId: event }).where(eq(schema.enquiries.id, hers.enquiry));
    expect(await shown(hers.person)).toEqual([event, booking, note].sort());
    expect(await shown(his.person)).toEqual([]);
    await db.update(schema.enquiries).set({ eventId: event }).where(eq(schema.enquiries.id, his.enquiry));
    expect([await shown(hers.person), await shown(his.person)]).toEqual([[], []]);
  });

  it("lists no proposal of another venue that names this venue's enquiry or deal, nor any version of it", async () => {
    const db = drizzle(pool, { schema });
    const ours = await clientHere("Innes", "Quillbank");
    const own = only(await db.insert(schema.proposals).values({
      venueId, opportunityId: ours.deal, enquiryId: ours.enquiry, title: "Quillbank supper proposal",
    }).returning({ id: schema.proposals.id }), "his own proposal").id;
    // As a deal's, a proposal's enquiry and its deal are each checked by id alone.
    const payload: ProposalVersionPayload = {
      schemaVersion: PROPOSAL_VERSION_PAYLOAD_SCHEMA_VERSION,
      title: "Harbourside dinner proposal",
      clientMessage: null,
      configurationId: null,
      layoutRevision: null,
      capacityNote: null,
      quote: {
        quoteId: null, currency: "GBP",
        lineItems: [{ description: "Room hire", quantity: 1, unitAmountMinor: 80_000, lineTotalMinor: 80_000 }],
        subtotalMinor: 80_000, totalMinor: 80_000,
      },
      facts: { eventDate: "2027-09-18", guestCount: 60, occasion: "dinner", roomName: "TEST ONLY room", roomSlug: "room" },
    };
    const fromHisEnquiry = only(await db.insert(schema.proposals).values({
      venueId: otherVenueId, enquiryId: ours.enquiry, title: "Harbourside dinner proposal", currentVersion: 1,
    }).returning({ id: schema.proposals.id }), "another venue's proposal from his enquiry").id;
    const version = only(await db.insert(schema.proposalVersions).values({
      proposalId: fromHisEnquiry, version: 1, payload, sourceHash: proposalVersionPayloadDigest(payload),
    }).returning({ id: schema.proposalVersions.id }), "its version").id;
    const forHisDeal = only(await db.insert(schema.proposals).values({
      venueId: otherVenueId, opportunityId: ours.deal, title: "Harbourside supper proposal",
    }).returning({ id: schema.proposals.id }), "another venue's proposal for his deal").id;

    // His file is his own enquiry, deal and proposal, and nothing of the other venue's.
    const { opened, body } = await answered(`contact/${ours.person}`, "admin");
    expect(opened.entries.map((entry) => entry.id).sort()).toEqual([ours.enquiry, ours.deal, own].sort());
    for (const text of [fromHisEnquiry, version, forHisDeal, "Harbourside"]) expect(body, text).not.toContain(text);
  });

  it("lists no event of another venue that names this venue's deal", async () => {
    const db = drizzle(pool, { schema });
    const ours = await clientHere("Mirren", "Galaday");
    const own = only(await db.insert(schema.events).values({ venueId, name: "Galaday supper", opportunityId: ours.deal })
      .returning({ id: schema.events.id }), "her own event").id;
    // An event's deal is checked by its id alone.
    const theirs = only(await db.insert(schema.events).values({ venueId: otherVenueId, name: "Harbourside ceilidh", opportunityId: ours.deal })
      .returning({ id: schema.events.id }), "another venue's event of her deal").id;

    // Her file is her own enquiry, deal and event, and nothing of the other venue's.
    const { opened, body } = await answered(`contact/${ours.person}`, "admin");
    expect(opened.entries.map((entry) => entry.id).sort()).toEqual([ours.enquiry, ours.deal, own].sort());
    for (const text of [theirs, "Harbourside"]) expect(body, text).not.toContain(text);
  });

  it("lists no Diary booking of another venue that names this venue's enquiry", async () => {
    const db = drizzle(pool, { schema });
    const ours = await clientHere("Struan", "Daybook");
    // A show-round and a first interest hold no event; each names the enquiry
    // it came from, which the database checks by its id alone.
    const booking = async (venue: string, spaceId: string, kind: "viewing" | "prospect", title: string): Promise<string> =>
      only(await db.insert(schema.bookings).values({
        venueId: venue, spaceId, kind, title, enquiryId: ours.enquiry,
        startsAt: new Date("2027-05-04T14:00:00.000Z"), endsAt: new Date("2027-05-04T15:00:00.000Z"),
      }).returning({ id: schema.bookings.id }), title).id;
    const own = await booking(venueId, id("space"), "viewing", "Daybook show-round");
    const theirShowRound = await booking(otherVenueId, id("otherSpace"), "viewing", "Harbourside show-round");
    const theirInterest = await booking(otherVenueId, id("otherSpace"), "prospect", "Harbourside interest");

    // His file is his own enquiry, deal and show-round, and nothing of the other venue's.
    const { opened, body } = await answered(`contact/${ours.person}`, "admin");
    expect(opened.entries.map((entry) => entry.id).sort()).toEqual([ours.enquiry, ours.deal, own].sort());
    for (const text of [theirShowRound, theirInterest, "Harbourside"]) expect(body, text).not.toContain(text);
  });

  it("keeps two people who share an inbox, one of them made from the other's enquiry, in two files", async () => {
    const db = drizzle(pool, { schema });
    const inbox = `gilmours-${venueId}@file.invalid`;
    const person = async (name: string): Promise<string> => {
      const made = only(await db.insert(schema.contacts).values({ venueId, name, email: inbox })
        .returning({ id: schema.contacts.id }), name).id;
      await db.insert(schema.contactPoints).values({ venueId, contactId: made, kind: "email", value: inbox, displayValue: inbox, isPrimary: true });
      return made;
    };
    const anna = await person("Anna Gilmour");
    const ben = await person("Ben Gilmour");
    const enquiry = async (name: string, contactId: string): Promise<string> => only(await db.insert(schema.enquiries).values({
      venueId, spaceId: id("space"), contactId, name, email: inbox, guestEmail: inbox, guestName: name, state: "submitted",
    }).returning({ id: schema.enquiries.id }), `${name}'s enquiry`).id;
    const annaEnquiry = await enquiry("Anna Gilmour", anna);
    const benEnquiry = await enquiry("Ben Gilmour", ben);
    // The lead the inbox's first enquiry wrote, and Ben's record, made by the
    // office from Anna's enquiry. Nobody has merged the two, and nobody has
    // marked them as two people either.
    const lead = only(await db.insert(schema.guestLeads).values({ email: inbox, name: "Anna Gilmour", firstEnquiryId: annaEnquiry })
      .returning({ id: schema.guestLeads.id }), "the inbox's lead").id;
    await pool.query("UPDATE contacts SET source_enquiry_id = $1 WHERE id = $2", [annaEnquiry, ben]);
    const annaDeal = only(await db.insert(schema.opportunities).values({
      venueId, title: "Gilmour anniversary", primaryContactId: anna, sourceEnquiryId: annaEnquiry,
    }).returning({ id: schema.opportunities.id }), "Anna's deal").id;
    const benDeal = only(await db.insert(schema.opportunities).values({ venueId, title: "Gilmour retirement", primaryContactId: ben })
      .returning({ id: schema.opportunities.id }), "Ben's deal").id;

    const annaFile = await file(`contact/${anna}`, "admin");
    expect(annaFile.person.records).toEqual([{ kind: "contact", id: anna }]);
    expect(annaFile.entries.map((entry) => entry.id).sort()).toEqual([annaEnquiry, annaDeal].sort());
    const benFile = await file(`contact/${ben}`, "admin");
    expect(benFile.person.records).toEqual([{ kind: "contact", id: ben }]);
    expect(benFile.entries.map((entry) => entry.id).sort()).toEqual([benEnquiry, benDeal].sort());
    // The lead stands for the inbox, which is two people's: it joins neither.
    // Both enquiries from it are in their files, so its own holds neither, and
    // says that there are two: a guest is on record because they enquired.
    const leadFile = await file(`lead/${lead}`, "admin");
    expect(leadFile.person.records).toEqual([{ kind: "lead", id: lead }]);
    expect(leadFile.entries).toEqual([]);
    expect(leadFile.enquiriesElsewhere).toBe(2);
    // Each of them is told of the other's, from the inbox they share.
    expect([annaFile.enquiriesElsewhere, benFile.enquiriesElsewhere]).toEqual([1, 1]);
    // The search lists each of them, and the inbox's lead, as a row of its own.
    const response = await server.inject({ method: "GET", url: "/clients/search?q=gilmour", headers: bearer("staff") });
    expect(response.statusCode).toBe(200);
    const people = response.json<{ data: { people: { records: Ref[] }[] } }>().data.people;
    expect(people.map((row) => row.records)).toEqual(expect.arrayContaining([
      [{ kind: "contact", id: anna }], [{ kind: "contact", id: ben }], [{ kind: "lead", id: lead }],
    ]));
    expect(people).toHaveLength(3);
  });

  it("keeps two people who enquire from one account in two files without it, though nobody has marked them as two", async () => {
    const db = drizzle(pool, { schema });
    // One household account sent Isla's enquiry and Tom's, and one more that
    // names nobody; a layout of the account's became an event. Isla and Tom
    // are two People Book people nobody has merged, and no mark says they
    // are two: the state of every pair nobody has looked at.
    const account = randomUUID();
    await db.insert(schema.users).values({ id: account, email: `${account}@file.invalid`, name: "Rennie household", role: "client" });
    const person = async (name: string): Promise<string> => only(await db.insert(schema.contacts).values({
      venueId, name, email: `${name.split(" ")[0]?.toLowerCase() ?? "person"}-rennie-${venueId}@file.invalid`,
    }).returning({ id: schema.contacts.id }), name).id;
    const isla = await person("Isla Rennie");
    const tom = await person("Tom Rennie");
    const enquiry = async (name: string, contactId: string | null, createdAt: string): Promise<string> => only(await db.insert(schema.enquiries).values({
      venueId, spaceId: id("space"), userId: account, contactId, name, email: `${account}@file.invalid`, state: "submitted",
      createdAt: new Date(createdAt),
    }).returning({ id: schema.enquiries.id }), `${name}'s enquiry`).id;
    const islaEnquiry = await enquiry("Isla Rennie", isla, "2026-10-01T09:00:00.000Z");
    const tomEnquiry = await enquiry("Tom Rennie", tom, "2026-10-02T09:00:00.000Z");
    const unnamed = await enquiry("Rennie household", null, "2026-10-03T09:00:00.000Z");
    const deal = async (title: string, contactId: string): Promise<string> => only(await db.insert(schema.opportunities).values({
      venueId, title, primaryContactId: contactId,
    }).returning({ id: schema.opportunities.id }), title).id;
    const islaDeal = await deal("Rennie wedding", isla);
    const tomDeal = await deal("Rennie retirement", tom);
    const layout = only(await db.insert(schema.configurations).values({
      venueId, spaceId: id("space"), userId: account, name: "TEST ONLY layout", layoutStyle: "custom",
    }).returning({ id: schema.configurations.id }), "the account's layout").id;
    const event = only(await db.insert(schema.events).values({ venueId, name: "Rennie supper" })
      .returning({ id: schema.events.id }), "event").id;
    await db.insert(schema.eventConfigurationLinks).values({ eventId: event, configurationId: layout, linkType: "source_configuration" });
    const theAccounts = [unnamed, event];

    // Each file holds its person's own records and none of the account's, from
    // whichever side it is opened.
    const islaFile = await file(`contact/${isla}`, "admin");
    expect(islaFile.person.records).toEqual([{ kind: "contact", id: isla }]);
    expect(islaFile.entries.map((entry) => entry.id).sort()).toEqual([islaEnquiry, islaDeal].sort());
    const tomFile = await file(`contact/${tom}`, "admin");
    expect(tomFile.person.records).toEqual([{ kind: "contact", id: tom }]);
    expect(tomFile.entries.map((entry) => entry.id).sort()).toEqual([tomEnquiry, tomDeal].sort());
    for (const opened of [islaFile, tomFile]) {
      expect(opened.person.emails).not.toContain(`${account}@file.invalid`);
      for (const theirs of theAccounts) expect(opened.entries.map((entry) => entry.id)).not.toContain(theirs);
    }
    // Each file is named for its own person and lists that person's address alone.
    expect(islaFile.person.name).toBe("Isla Rennie");
    expect(islaFile.person.emails).toEqual([`isla-rennie-${venueId}@file.invalid`]);
    expect(tomFile.person.name).toBe("Tom Rennie");
    expect(tomFile.person.emails).toEqual([`tom-rennie-${venueId}@file.invalid`]);
    // Opened on the account, neither of them is in it: it holds the enquiry
    // that names nobody, which no other file does, and its own event.
    const accountFile = await file(`user/${account}`, "admin");
    expect(accountFile.person.records).toEqual([{ kind: "user", id: account }]);
    expect(accountFile.entries.map((entry) => entry.id).sort()).toEqual([...theAccounts].sort());
    for (const theirs of [islaEnquiry, islaDeal, tomEnquiry, tomDeal]) {
      expect(accountFile.entries.map((entry) => entry.id)).not.toContain(theirs);
    }
    // The search lists the two of them, and the account, as a row each, and
    // each row is named for, and opens on, its own record.
    const response = await server.inject({ method: "GET", url: "/clients/search?q=rennie", headers: bearer("staff") });
    expect(response.statusCode).toBe(200);
    const people = response.json<{ data: { people: { ref: Ref; name: string | null; records: Ref[] }[] } }>().data.people;
    expect(people.map((row) => ({ ref: row.ref, name: row.name, records: row.records }))).toEqual(expect.arrayContaining([
      { ref: { kind: "contact", id: isla }, name: "Isla Rennie", records: [{ kind: "contact", id: isla }] },
      { ref: { kind: "contact", id: tom }, name: "Tom Rennie", records: [{ kind: "contact", id: tom }] },
      { ref: { kind: "user", id: account }, name: "Rennie household", records: [{ kind: "user", id: account }] },
    ]));
    expect(people).toHaveLength(3);
  });

  it("shows an enquiry that a shared account sent and that names nobody in the account's own file, to the roles that read it, and nobody else's records with it", async () => {
    const db = drizzle(pool, { schema });
    // An agency's one sign-in: an enquiry for Nora, one for Percy, two that
    // name nobody, one more sent as a guest from an address of its own, which
    // a lead stands for, and one at another venue.
    const account = randomUUID();
    const inbox = `corbie-guest-${venueId}@file.invalid`;
    await db.insert(schema.users).values({ id: account, email: `${account}@file.invalid`, name: "Corbie Agency", role: "client" });
    const person = async (name: string): Promise<string> => only(await db.insert(schema.contacts).values({
      venueId, name, email: `${name.split(" ")[0]?.toLowerCase() ?? "person"}-corbie-${venueId}@file.invalid`,
    }).returning({ id: schema.contacts.id }), name).id;
    const nora = await person("Nora Corbie");
    const percy = await person("Percy Corbie");
    const enquiry = async (name: string, contactId: string | null, guestEmail: string | null = null, venue = venueId, room = id("space")): Promise<string> =>
      only(await db.insert(schema.enquiries).values({
        venueId: venue, spaceId: room, userId: account, contactId, name, email: `${account}@file.invalid`, guestEmail, state: "submitted",
      }).returning({ id: schema.enquiries.id }), `${name}'s enquiry`).id;
    const noras = await enquiry("Nora Corbie", nora);
    const percys = await enquiry("Percy Corbie", percy);
    const unnamed = await enquiry("Corbie Agency", null);
    const unnamedToo = await enquiry("Corbie Agency", null);
    const guests = await enquiry("Corbie guest", null, inbox);
    const lead = only(await db.insert(schema.guestLeads).values({ email: inbox, name: "Corbie guest", firstEnquiryId: guests })
      .returning({ id: schema.guestLeads.id }), "the guest's lead").id;
    const elsewhere = await enquiry("Corbie Agency", null, null, otherVenueId, id("otherSpace"));
    // A deal made from one of the two that name nobody is the account's; one
    // made from the other, and led by Nora, is Nora's.
    const deal = async (title: string, sourceEnquiryId: string, contactId: string | null): Promise<string> =>
      only(await db.insert(schema.opportunities).values({ venueId, title, sourceEnquiryId, primaryContactId: contactId })
        .returning({ id: schema.opportunities.id }), title).id;
    const accountsDeal = await deal("Corbie launch", unnamed, null);
    const norasDeal = await deal("Corbie supper", unnamedToo, nora);

    const seen = async (ref: string, role: string): Promise<string[]> => (await file(ref, role)).entries.map((entry) => entry.id).sort();
    for (const role of ["admin", "manager", "staff", "sales"]) {
      expect(await seen(`user/${account}`, role), role).toEqual([unnamed, unnamedToo, accountsDeal].sort());
      expect(await seen(`contact/${nora}`, role), role).toEqual([noras, norasDeal].sort());
      expect(await seen(`contact/${percy}`, role), role).toEqual([percys]);
      expect(await seen(`lead/${lead}`, role), role).toEqual([guests]);
    }
    // The floor's hallkeeper reads the enquiries, and none of the commercial record.
    expect(await seen(`user/${account}`, "hallkeeper")).toEqual([unnamed, unnamedToo].sort());
    // Every enquiry this venue holds is in one file, and in one alone; the
    // account's names neither person, and says it is whole.
    const opened = await answered(`user/${account}`, "admin");
    expect(opened.opened.person.records).toEqual([{ kind: "user", id: account }]);
    expect(opened.opened.complete).toBe(true);
    for (const text of [nora, percy, noras, percys, guests, norasDeal, elsewhere, "Nora", "Percy"]) expect(opened.body, text).not.toContain(text);
    // The other venue reads its own enquiry from the account, and none of these.
    const other = await open(`user/${account}`, "admin", otherVenueId);
    expect(other.statusCode).toBe(200);
    expect(other.json<{ data: LiveFile }>().data.entries.map((entry) => entry.id)).toEqual([elsewhere]);
  });

  it("says how many enquiries an account sent when every one of them is filed under two other people, to every role that opens it", async () => {
    const db = drizzle(pool, { schema });
    // A planner's sign-in: two enquiries for Una and one for Vic, none that
    // names nobody, and one at another venue.
    const account = randomUUID();
    await db.insert(schema.users).values({ id: account, email: `${account}@file.invalid`, name: "Tarbet Planning", role: "client" });
    const person = async (name: string): Promise<string> => only(await db.insert(schema.contacts).values({
      venueId, name, email: `${name.split(" ")[0]?.toLowerCase() ?? "person"}-tarbet-${venueId}@file.invalid`,
    }).returning({ id: schema.contacts.id }), name).id;
    const una = await person("Una Tarbet");
    const vic = await person("Vic Tarbet");
    const enquiry = async (contactId: string | null, venue = venueId, room = id("space"), email = `${account}@file.invalid`): Promise<string> =>
      only(await db.insert(schema.enquiries).values({
        venueId: venue, spaceId: room, userId: account, contactId, name: "Tarbet Planning", email, state: "submitted",
      }).returning({ id: schema.enquiries.id }), "an enquiry").id;
    const unas = [await enquiry(una), await enquiry(una)];
    // Sent before the account changed its address: only the account says whose it was.
    const vics = await enquiry(vic, venueId, id("space"), `before-${account}@file.invalid`);
    await enquiry(null, otherVenueId, id("otherSpace"));

    for (const role of ["admin", "sales", "hallkeeper"]) {
      const opened = await file(`user/${account}`, role);
      expect(opened.entries, role).toEqual([]);
      expect(opened.enquiriesElsewhere, role).toBe(3);
    }
    // Each person's file holds theirs, and nothing of theirs is anywhere else.
    const unasFile = await file(`contact/${una}`, "admin");
    expect(unasFile.entries.map((entry) => entry.id).sort()).toEqual([...unas].sort());
    expect(unasFile.enquiriesElsewhere).toBe(0);
    expect((await file(`contact/${vic}`, "admin")).entries.map((entry) => entry.id)).toEqual([vics]);
  });

  it("keeps an enquiry from an inbox two people hold, filed under neither of them, in the guest's own file and in no one else's", async () => {
    const db = drizzle(pool, { schema });
    // Moira and Neil share an inbox, so an enquiry sent from it on the website
    // is filed under neither (services/people-link.ts).
    const inbox = `kinloch-${venueId}@file.invalid`;
    const person = async (name: string, values: Partial<typeof schema.contacts.$inferInsert> = {}, holdsInbox = true): Promise<string> => {
      const made = only(await db.insert(schema.contacts).values({ venueId, name, ...values }).returning({ id: schema.contacts.id }), name).id;
      if (holdsInbox) await db.insert(schema.contactPoints).values({ venueId, contactId: made, kind: "email", value: inbox, displayValue: inbox, isPrimary: true });
      return made;
    };
    const moira = await person("Moira Kinloch", { email: inbox });
    const neil = await person("Neil Kinloch", { email: inbox });
    const removed = await person("Removed Kinloch", { deletedAt: new Date() }, false);
    const enquiry = async (contactId: string | null): Promise<string> => only(await db.insert(schema.enquiries).values({
      venueId, spaceId: id("space"), contactId, name: "Kinloch", email: inbox, guestEmail: inbox, guestName: "Kinloch", state: "submitted",
    }).returning({ id: schema.enquiries.id }), "an enquiry").id;
    const unfiled = await enquiry(null);
    // One filed under a person the venue has removed since is nobody's either.
    const orphaned = await enquiry(removed);
    const moiras = await enquiry(moira);
    // One the office made Orla's record from is hers, though it is not filed under her.
    const orlas = await enquiry(null);
    const orla = await person("Orla Kinloch", { email: `orla-${inbox}`, sourceEnquiryId: orlas }, false);
    const lead = only(await db.insert(schema.guestLeads).values({ email: inbox, name: "Kinloch", firstEnquiryId: unfiled })
      .returning({ id: schema.guestLeads.id }), "the inbox's lead").id;
    const deal = only(await db.insert(schema.opportunities).values({ venueId, title: "Kinloch ceilidh", sourceEnquiryId: unfiled })
      .returning({ id: schema.opportunities.id }), "the deal made from it").id;

    const seen = async (ref: string, role = "admin"): Promise<{ entries: string[]; elsewhere: number; records: Ref[] }> => {
      const opened = await file(ref, role);
      return { entries: opened.entries.map((entry) => entry.id).sort(), elsewhere: opened.enquiriesElsewhere, records: opened.person.records };
    };
    const records = [{ kind: "lead", id: lead }];
    for (const role of ["admin", "manager", "staff", "sales"]) {
      expect(await seen(`lead/${lead}`, role), role).toEqual({ entries: [unfiled, orphaned, deal].sort(), elsewhere: 2, records });
    }
    expect(await seen(`lead/${lead}`, "hallkeeper")).toEqual({ entries: [unfiled, orphaned].sort(), elsewhere: 2, records });
    // Neither of the two who share it is given it, and each is told of what is not theirs.
    expect(await seen(`contact/${moira}`)).toEqual({ entries: [moiras], elsewhere: 3, records: [{ kind: "contact", id: moira }] });
    expect(await seen(`contact/${neil}`)).toEqual({ entries: [], elsewhere: 4, records: [{ kind: "contact", id: neil }] });
    // Orla's page gives the inbox as an address of hers, since her enquiry came from it: so do three that are not hers.
    expect(await seen(`contact/${orla}`)).toEqual({ entries: [orlas], elsewhere: 3, records: [{ kind: "contact", id: orla }] });
    // The search still lists the guest, and each person, as a row of their own.
    const response = await server.inject({ method: "GET", url: "/clients/search?q=kinloch", headers: bearer("staff") });
    const people = response.json<{ data: { people: { records: Ref[] }[] } }>().data.people;
    expect(people.map((row) => row.records)).toEqual(expect.arrayContaining([records, ...[moira, neil, orla].map((one) => [{ kind: "contact", id: one }])]));
    expect(people).toHaveLength(4);
  });

  it("keeps two people who share an inbox apart however its address was written, and follows one person's own", async () => {
    const db = drizzle(pool, { schema });
    // A blank that is no space at the end of an address, and a letter that JavaScript and PostgreSQL write small in two ways.
    for (const [n, write] of [(at: string) => `${at}\u00a0`, (at: string) => `\t${at}`, (at: string) => `\u03a3\u0391\u03a3${at}`].entries()) {
      const inbox = write(`@writeright-${String(n)}-${venueId}.invalid`);
      const holds = async (name: string, address: string): Promise<string> => {
        const made = only(await db.insert(schema.contacts).values({ venueId, name }).returning({ id: schema.contacts.id }), name).id;
        await db.insert(schema.contactPoints).values({ venueId, contactId: made, kind: "email", value: normaliseEmail(address) ?? "", displayValue: address, isPrimary: true });
        return made;
      };
      const enquire = async (address: string, from: { contactId?: string; userId?: string }): Promise<string> => only(await db.insert(schema.enquiries).values({
        venueId, spaceId: id("space"), name: "Writeright", email: `${randomUUID()}@file.invalid`, guestEmail: address, guestName: "Writeright", state: "submitted", ...from,
      }).returning({ id: schema.enquiries.id }), "an enquiry").id;
      const moira = await holds("Moira Writeright", inbox);
      await holds("Neil Writeright", inbox);
      const neils = randomUUID();
      await db.insert(schema.users).values({ id: neils, email: `${neils}@file.invalid`, name: "Neil Writeright", role: "client" });
      const hers = await enquire(inbox, { contactId: moira });
      const his = await enquire(inbox, { userId: neils });
      await db.insert(schema.guestLeads).values({ email: inbox, name: "Writeright" });
      for (const [ref, records, entries] of [[`contact/${moira}`, [{ kind: "contact", id: moira }], [hers]], [`user/${neils}`, [{ kind: "user", id: neils }], [his]]] as const) {
        const opened = await file(ref);
        expect(opened.person.records, `${String(n)} ${ref}`).toEqual(records);
        expect(opened.entries.map((entry) => entry.id), `${String(n)} ${ref}`).toEqual(entries);
      }
    }
    // One person's own address is followed with a blank at its end as without: from her record to the enquiry nobody filed.
    const own = `una-${venueId}@writeright.invalid\u00a0`;
    const una = only(await db.insert(schema.contacts).values({ venueId, name: "Una Writeright" }).returning({ id: schema.contacts.id }), "Una").id;
    await db.insert(schema.contactPoints).values({ venueId, contactId: una, kind: "email", value: normaliseEmail(own) ?? "", displayValue: own, isPrimary: true });
    const enquiry = { venueId, spaceId: id("space"), name: "Una Writeright", email: `${randomUUID()}@file.invalid`, guestEmail: own, guestName: "Una Writeright", state: "submitted" as const };
    const sent = await db.insert(schema.enquiries).values([{ ...enquiry, contactId: una }, enquiry]).returning({ id: schema.enquiries.id });
    await db.insert(schema.guestLeads).values({ email: own, name: "Una Writeright" });
    const opened = await file(`contact/${una}`);
    expect(opened.person.records.map((record) => record.kind)).toEqual(["contact", "lead"]);
    expect(opened.entries.map((entry) => entry.id).sort()).toEqual(sent.map((row) => row.id).sort());
  });

  it("tells of an enquiry sent signed in from an address that is a person's too, while the account is not known to be theirs", async () => {
    const db = drizzle(pool, { schema });
    // Wren is in the book. Somebody signed in with Wren's address and enquired; nobody has filed it, and nothing says the
    // account is Wren's. Such an enquiry keeps its address in `email` alone, typed here as an address often is.
    const address = `wren-${venueId}@file.invalid`;
    const wren = only(await db.insert(schema.contacts).values({ venueId, name: "Wren Abernethy", email: address }).returning({ id: schema.contacts.id }), "Wren").id;
    const account = randomUUID();
    await db.insert(schema.users).values({ id: account, email: address, name: "W. Abernethy", role: "client" });
    const sent = only(await db.insert(schema.enquiries).values({
      venueId, spaceId: id("space"), userId: account, name: "W. Abernethy", email: ` ${address.toUpperCase()} `, state: "submitted",
    }).returning({ id: schema.enquiries.id }), "the enquiry").id;
    const wrens = await file(`contact/${wren}`, "admin");
    expect(wrens.entries).toEqual([]);
    expect(wrens.enquiriesElsewhere).toBe(1);
    // It is in the account's own file, which has nothing else to tell of.
    const accounts = await file(`user/${account}`, "admin");
    expect(accounts.entries.map((entry) => entry.id)).toEqual([sent]);
    expect(accounts.enquiriesElsewhere).toBe(0);
  });

  it("names no room for an enquiry whose guest chose none, though the enquiry is filed under one", async () => {
    const db = drizzle(pool, { schema });
    const iona = only(await db.insert(schema.contacts).values({ venueId, name: "Iona Fairlie", email: `iona-${venueId}@file.invalid` }).returning({ id: schema.contacts.id }), "Iona").id;
    const enquiry = async (roomChosen: boolean): Promise<string> => only(await db.insert(schema.enquiries).values({
      venueId, spaceId: id("space"), roomChosen, contactId: iona, name: "Iona Fairlie", email: `iona-${venueId}@file.invalid`, state: "submitted",
    }).returning({ id: schema.enquiries.id }), "an enquiry").id;
    const chose = await enquiry(true);
    const choseNone = await enquiry(false);
    const opened = await read(`contact/${iona}`, "admin");
    const factsOf = (one: string) => opened.entries.find((entry) => entry.id === one)?.facts;
    expect(factsOf(chose)).toEqual({ state: "submitted", room: "TEST ONLY room" });
    expect(factsOf(choseNone)).toEqual({ state: "submitted" });
  });

  it("says how many guests an enquiry is for, and nothing of them where nobody gave a number, a 0 included", async () => {
    const db = drizzle(pool, { schema });
    const email = `morag-${venueId}@example.test`;
    const morag = only(await db.insert(schema.contacts).values({ venueId, name: "Morag Fairlie", email }).returning({ id: schema.contacts.id }), "Morag").id;
    const enquiry = async (estimatedGuests: number | null): Promise<string> => only(await db.insert(schema.enquiries).values({
      venueId, spaceId: id("space"), contactId: morag, name: "Morag Fairlie", email, eventType: "dinner", estimatedGuests, state: "submitted",
    }).returning({ id: schema.enquiries.id }), "an enquiry").id;
    const [eighty, nought, none] = [await enquiry(80), await enquiry(0), await enquiry(null)];
    const opened = await read(`contact/${morag}`, "admin");
    const lineOf = (one: string) => opened.entries.find((entry) => entry.id === one)?.summary;
    expect([eighty, nought, none].map(lineOf)).toEqual(["Enquiry · dinner · 80 guests · submitted", "Enquiry · dinner · submitted", "Enquiry · dinner · submitted"]);
  });

  it("keeps two people in two files though the mark that they are two is held on a record merged into one of them since", async () => {
    const db = drizzle(pool, { schema });
    // The office marked an earlier record of Aila's and Bruce as two people,
    // then merged that record into Aila's other one. A merge rewrites no
    // mark, so it stays on the record merged away, and no mark names Aila's
    // live record. One account sent an enquiry for each of them.
    const person = async (name: string): Promise<string> => only(await db.insert(schema.contacts).values({
      venueId, name, email: `${name.split(" ")[0]?.toLowerCase() ?? "person"}-moncrieff-${venueId}@file.invalid`,
    }).returning({ id: schema.contacts.id }), name).id;
    const aila = await person("Aila Moncrieff");
    const bruce = await person("Bruce Moncrieff");
    const earlier = only(await db.insert(schema.contacts).values({
      venueId, name: "A. Moncrieff", mergedIntoId: aila, deletedAt: new Date(),
    }).returning({ id: schema.contacts.id }), "the record merged away").id;
    await pool.query(
      "INSERT INTO record_merges (venue_id, kind, survivor_id, merged_id, snapshot, moves) VALUES ($1, 'person', $2, $3, '{}'::jsonb, '[]'::jsonb)",
      [venueId, aila, earlier],
    );
    await pool.query(
      "INSERT INTO contact_kept_apart (venue_id, low_contact_id, high_contact_id) VALUES ($1, LEAST($2::uuid, $3::uuid), GREATEST($2::uuid, $3::uuid))",
      [venueId, earlier, bruce],
    );
    const account = randomUUID();
    await db.insert(schema.users).values({ id: account, email: `${account}@file.invalid`, name: "Moncrieff office", role: "client" });
    const enquiry = async (name: string, contactId: string): Promise<string> => only(await db.insert(schema.enquiries).values({
      venueId, spaceId: id("space"), userId: account, contactId, name, email: `${account}@file.invalid`, state: "submitted",
    }).returning({ id: schema.enquiries.id }), `${name}'s enquiry`).id;
    const ailaEnquiry = await enquiry("Aila Moncrieff", aila);
    const bruceEnquiry = await enquiry("Bruce Moncrieff", bruce);
    const deal = async (title: string, contactId: string): Promise<string> => only(await db.insert(schema.opportunities).values({
      venueId, title, primaryContactId: contactId,
    }).returning({ id: schema.opportunities.id }), title).id;
    const ailaDeal = await deal("Moncrieff launch", aila);
    const bruceDeal = await deal("Moncrieff dinner", bruce);

    const ailaFile = await file(`contact/${aila}`, "admin");
    expect(ailaFile.person.records).toEqual([{ kind: "contact", id: aila }]);
    expect(ailaFile.person.name).toBe("Aila Moncrieff");
    expect(ailaFile.entries.map((entry) => entry.id).sort()).toEqual([ailaEnquiry, ailaDeal].sort());
    const bruceFile = await file(`contact/${bruce}`, "admin");
    expect(bruceFile.person.records).toEqual([{ kind: "contact", id: bruce }]);
    expect(bruceFile.person.name).toBe("Bruce Moncrieff");
    expect(bruceFile.entries.map((entry) => entry.id).sort()).toEqual([bruceEnquiry, bruceDeal].sort());
    // The account both enquired from is in neither file, and names neither of them.
    const accountFile = await file(`user/${account}`, "admin");
    expect(accountFile.person.records).toEqual([{ kind: "user", id: account }]);
    // The search lists the two of them, and the account, as a row each.
    const response = await server.inject({ method: "GET", url: "/clients/search?q=moncrieff", headers: bearer("staff") });
    expect(response.statusCode).toBe(200);
    const people = response.json<{ data: { people: { records: Ref[] }[] } }>().data.people;
    expect(people.map((row) => row.records)).toEqual(expect.arrayContaining([
      [{ kind: "contact", id: aila }], [{ kind: "contact", id: bruce }], [{ kind: "user", id: account }],
    ]));
    expect(people).toHaveLength(3);
  });

  it("leaves a deal made from someone's enquiry, and taken over by another person, in that other person's file", async () => {
    const db = drizzle(pool, { schema });
    const person = async (name: string): Promise<string> => only(await db.insert(schema.contacts).values({
      venueId, name, email: `${name.split(" ")[0]?.toLowerCase() ?? "person"}-${venueId}@file.invalid`,
    }).returning({ id: schema.contacts.id }), name).id;
    // Callum, a PA, enquired for his director Dana, who took the deal over.
    const callum = await person("Callum Shearer");
    const dana = await person("Dana Strachan");
    const asked = only(await db.insert(schema.enquiries).values({
      venueId, spaceId: id("space"), contactId: callum, name: "Callum Shearer", email: `callum-${venueId}@file.invalid`, state: "submitted",
    }).returning({ id: schema.enquiries.id }), "Callum's enquiry").id;
    const deal = only(await db.insert(schema.opportunities).values({
      venueId, title: "Strachan board dinner", primaryContactId: dana, sourceEnquiryId: asked,
    }).returning({ id: schema.opportunities.id }), "the deal").id;
    const note = only(await db.insert(schema.activities).values({ venueId, opportunityId: deal, type: "call", body: "Dana confirmed the menu" })
      .returning({ id: schema.activities.id }), "note").id;
    const proposal = only(await db.insert(schema.proposals).values({
      venueId, opportunityId: deal, enquiryId: asked, title: "Strachan board dinner",
    }).returning({ id: schema.proposals.id }), "proposal").id;
    const event = only(await db.insert(schema.events).values({ venueId, name: "Strachan board dinner", opportunityId: deal })
      .returning({ id: schema.events.id }), "event").id;
    const booking = only(await db.insert(schema.bookings).values({
      venueId, spaceId: id("space"), eventId: event, enquiryId: asked, kind: "ink", title: "Strachan board dinner",
      startsAt: new Date("2027-03-05T18:00:00.000Z"), endsAt: new Date("2027-03-05T23:00:00.000Z"),
    }).returning({ id: schema.bookings.id }), "booking").id;

    const seen = async (ref: string): Promise<string[]> => (await file(ref, "admin")).entries.map((entry) => entry.id).sort();
    expect(await seen(`contact/${callum}`)).toEqual([asked]);
    expect(await seen(`contact/${dana}`)).toEqual([deal, note, proposal, event, booking].sort());
  });

  it("finds the events laid out from a person's own layouts and their enquiries' layouts, never another person's deal's", async () => {
    const db = drizzle(pool, { schema });
    const account = async (name: string): Promise<string> => {
      const made = randomUUID();
      await db.insert(schema.users).values({ id: made, email: `${made}@file.invalid`, name, role: "client" });
      return made;
    };
    const layout = async (userId: string | null): Promise<string> => only(await db.insert(schema.configurations).values({
      venueId, spaceId: id("space"), userId, name: "TEST ONLY layout", layoutStyle: "custom", isPublicPreview: userId === null,
    }).returning({ id: schema.configurations.id }), "layout").id;
    const event = async (name: string, opportunityId: string | null = null): Promise<string> => only(await db.insert(schema.events)
      .values({ venueId, name, opportunityId }).returning({ id: schema.events.id }), name).id;
    const link = async (eventId: string, configurationId: string): Promise<void> => {
      await db.insert(schema.eventConfigurationLinks).values({ eventId, configurationId, linkType: "source_configuration" });
    };
    // Each on a day of its own: two ink bookings of one room may not overlap.
    const booking = async (eventId: string, day: string): Promise<string> => only(await db.insert(schema.bookings).values({
      venueId, spaceId: id("space"), eventId, kind: "ink", title: "TEST ONLY booking",
      startsAt: new Date(`${day}T17:00:00.000Z`), endsAt: new Date(`${day}T23:00:00.000Z`),
    }).returning({ id: schema.bookings.id }), "booking").id;

    // Ailsa is the venue's by her layouts alone: one is the source of her
    // ceilidh, booked in the Diary; the other was laid out for a gala that is
    // another person's deal.
    const ailsa = await account("Ailsa Ferrier");
    const ceilidh = await event("Ferrier ceilidh");
    await link(ceilidh, await layout(ailsa));
    const ceilidhBooking = await booking(ceilidh, "2027-04-10");
    const othersDeal = only(await db.insert(schema.opportunities).values({ venueId, title: "Lindsay gala", primaryContactId: id("ewan") })
      .returning({ id: schema.opportunities.id }), "another person's deal").id;
    const gala = await event("Lindsay gala", othersDeal);
    await link(gala, await layout(ailsa));
    await booking(gala, "2027-04-11");
    const ailsaFile = await file(`user/${ailsa}`);
    expect(ailsaFile.entries.map((entry) => entry.id).sort()).toEqual([ceilidh, ceilidhBooking].sort());

    // Ruaridh enquired with a layout drawn as a guest; the venue's event was laid out from it.
    const ruaridh = await account("Ruaridh Ferrier");
    const drawn = await layout(null);
    const asked = only(await db.insert(schema.enquiries).values({
      venueId, spaceId: id("space"), userId: ruaridh, configurationId: drawn, name: "Ruaridh Ferrier", email: `${ruaridh}@file.invalid`,
      state: "submitted",
    }).returning({ id: schema.enquiries.id }), "Ruaridh's enquiry").id;
    const dinner = await event("Ferrier dinner");
    await link(dinner, drawn);
    expect((await file(`user/${ruaridh}`)).entries.map((entry) => entry.id).sort()).toEqual([asked, dinner].sort());
  });

  it("says a file, and a search, is not whole when the person has more enquiries than one read follows", async () => {
    const db = drizzle(pool, { schema });
    const busy = randomUUID();
    const inbox = `busyfield-${venueId}@file.invalid`;
    await db.insert(schema.users).values({ id: busy, email: `${busy}@file.invalid`, name: "Morven Busyfield", role: "client" });
    // A thousand enquiries from her account, exactly what one read gathers;
    // the first also gave her guest address, which leads past them.
    await pool.query(
      `INSERT INTO enquiries (venue_id, space_id, user_id, name, email, guest_email, state, created_at)
       SELECT $1, $2, $3, 'Morven Busyfield', $4, CASE WHEN n = 1 THEN $5 END, 'submitted', timestamptz '2026-01-01 00:00Z' + n * interval '1 minute'
       FROM generate_series(1, 1000) AS n`,
      [venueId, id("space"), busy, `${busy}@file.invalid`, inbox],
    );
    const first = (await pool.query<{ id: string }>("SELECT id FROM enquiries WHERE user_id = $1 AND guest_email = $2", [busy, inbox])).rows[0]?.id;
    await db.insert(schema.guestLeads).values({ email: inbox, name: "Morven Busyfield", firstEnquiryId: first });
    // One more under that address, sent as a guest.
    await db.insert(schema.enquiries).values({
      venueId, spaceId: id("space"), name: "Morven Busyfield", email: inbox, guestEmail: inbox, state: "submitted",
    });

    const opened = await open(`user/${busy}`);
    expect(opened.statusCode).toBe(200);
    expect(opened.json<{ data: { complete: boolean } }>().data.complete).toBe(false);
    const found = await server.inject({ method: "GET", url: "/clients/search?q=busyfield", headers: bearer("staff") });
    expect(found.statusCode).toBe(200);
    expect(found.json<{ data: { peopleComplete: boolean } }>().data.peopleComplete).toBe(false);
  }, 60_000);

  it("follows nothing from the first enquiry past what one read gathers", async () => {
    const db = drizzle(pool, { schema });
    const busy = randomUUID();
    const inbox = `pastlimit-${venueId}@file.invalid`;
    await db.insert(schema.users).values({ id: busy, email: `${busy}@file.invalid`, name: "Catriona Pastlimit", role: "client" });
    const other = only(await db.insert(schema.contacts).values({ venueId, name: "Somebody Else" }).returning({ id: schema.contacts.id }), "person").id;
    // A thousand from her account; the next one is filed under somebody, and gave an address that a lead stands for.
    await pool.query(
      `INSERT INTO enquiries (venue_id, space_id, user_id, contact_id, name, email, guest_email, state, created_at)
       SELECT $1, $2, $3, CASE WHEN n = 1001 THEN $4::uuid END, 'Catriona Pastlimit', $5, CASE WHEN n = 1001 THEN $6 END, 'submitted',
         timestamptz '2026-01-01 00:00Z' + n * interval '1 minute' FROM generate_series(1, 1001) AS n`,
      [venueId, id("space"), busy, other, `${busy}@file.invalid`, inbox],
    );
    await db.insert(schema.guestLeads).values({ email: inbox, name: "Catriona Pastlimit" });
    const opened = await file(`user/${busy}`);
    expect(opened.complete).toBe(false);
    expect(opened.entries.filter((entry) => entry.kind === "enquiry")).toHaveLength(1000);
    expect(opened.person.records).toEqual([{ kind: "user", id: busy }]);
    // The page leaves out whoever no link holds, so the walk itself is asked too.
    const reached = await linkPeople(db, venueId, [{ kind: "user", id: busy }]);
    expect({ people: [...reached.contacts], leads: [...reached.leads.values()], enquiries: reached.enquiries.size, complete: reached.complete })
      .toEqual({ people: [], leads: [], enquiries: 1000, complete: false });
  }, 60_000);

  it("answers a person merged away with where they went, and an erased one as no such person", async () => {
    const merged = await open(`contact/${id("merged")}`);
    expect(merged.statusCode).toBe(200);
    expect(merged.json<{ data: unknown }>().data).toMatchObject({
      status: "merged", mergedInto: { id: id("contact"), name: "Morag Lindsay" }, mergeId: id("merge"),
    });
    const erased = await open(`contact/${id("erased")}`);
    expect(erased.statusCode).toBe(404);
    expect(erased.json<{ code: string }>().code).toBe("NOT_FOUND");
  });

  it("refuses a reference that is not one", async () => {
    expect((await open(`group/${id("contact")}`)).statusCode).toBe(400);
    expect((await open("contact/not-a-uuid")).statusCode).toBe(400);
  });
});
