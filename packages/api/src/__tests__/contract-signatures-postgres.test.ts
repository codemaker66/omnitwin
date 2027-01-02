import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  CONTRACT_CONSENT_STATEMENT,
  contractDocumentDigest,
  proposalVersionPayloadDigest,
  type ClientContractView,
  type StaffContractVersion,
  type StaffContractView,
} from "@omnitwin/types";
import { proposalContractRoutes, proposalShareContractRoutes } from "../routes/contracts.js";
import { openPaymentsDatabase, paymentsTestUrl, seedAcceptedProposal, type AcceptedProposalFixture } from "./helpers/payments-db.js";
import { QUOTE_VAT_ADDED, QUOTE_VAT_INCLUDED } from "./helpers/quote-with-vat.js";

// ---------------------------------------------------------------------------
// The contract's simple electronic signature through its real routes on
// migrated PostgreSQL (Plan 19 L5; Electronic Communications Act 2000 s.7):
//
//   - the venue prepares a version from the ACCEPTED proposal version and its
//     terms; the document names the client and their email and is hashed;
//   - the client signs exactly the version and document their page showed,
//     with a typed name and a ticked statement; the record keeps the name,
//     the email of record, the moment, the hash, the user agent, the words
//     agreed to and the link, and no IP address;
//   - a signature never changes; a change makes a new version, signed afresh;
//   - only the venue's own commercial team prepares or reads the record.
//
// A signature the venue writes down is in recorded-signatures-postgres.test.ts.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

interface Reply<T> { readonly status: number; readonly body: { readonly data?: T; readonly code?: string; readonly error?: string; readonly latestVersion?: number } }

const TERMS = "1. The deposit is 25% of the hire fee.\n2. Cancellation within 90 days of the event forfeits the deposit.";
const BROWSER = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";

describe.skipIf(paymentsTestUrl === undefined)("the contract's electronic signature on migrated PostgreSQL", () => {
  let pool: Pool;
  let server: FastifyInstance;
  const connectionName = `contracts_${randomUUID()}`;

  beforeAll(async () => {
    const opened = await openPaymentsDatabase(connectionName);
    pool = opened.pool;
    server = Fastify();
    await server.register(proposalContractRoutes, { db: opened.db, prefix: "/proposals" });
    await server.register(proposalShareContractRoutes, { db: opened.db, prefix: "/proposal-share" });
    await server.ready();
  }, 180_000);

  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  async function call<T>(method: "GET" | "POST", url: string, headers: Record<string, string> = {}, payload?: unknown): Promise<Reply<T>> {
    const res = await server.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }) });
    return { status: res.statusCode, body: res.body === "" ? {} : res.json() };
  }

  const prepare = (f: AcceptedProposalFixture, terms = TERMS, headers = f.staff) =>
    call<StaffContractVersion>("POST", `/proposals/${f.proposalId}/contract`, headers, { terms, version: 1 });
  /** Terms that say which contract version they were begun from. */
  const prepareFrom = (f: AcceptedProposalFixture, basedOn: number, terms: string) =>
    call<StaffContractVersion>("POST", `/proposals/${f.proposalId}/contract`, f.staff, { terms, version: 1, basedOn });
  const kept = async (f: AcceptedProposalFixture): Promise<[number, string][]> => {
    const staff = (await call<StaffContractView>("GET", `/proposals/${f.proposalId}/contract`, f.staff)).body.data;
    return (staff?.versions ?? []).map((v) => [v.version, v.document.terms]);
  };
  const read = (f: AcceptedProposalFixture) => call<ClientContractView>("GET", `/proposal-share/${f.token}/contract`);
  const sign = (f: AcceptedProposalFixture, version: StaffContractVersion, name = "Ada Client", extra: Record<string, unknown> = {}) =>
    call<{ signerName: string; signedAt: string; already: boolean }>("POST", `/proposal-share/${f.token}/contract/sign`, { "user-agent": BROWSER },
      { contractVersion: version.version, documentHash: version.documentHash, signerName: name, consent: true, consentStatement: CONTRACT_CONSENT_STATEMENT, ...extra });

  it("is prepared from the accepted version, naming the client and their email, and hashed", async () => {
    const f = await seedAcceptedProposal(pool);
    const made = await prepare(f);
    expect(made.status).toBe(201);
    const version = made.body.data;
    expect(version?.version).toBe(1);
    expect(version?.document).toMatchObject({
      client: { name: "Ada Client", email: f.clientEmail },
      proposal: { title: "Autumn gala, Grand Hall", version: 1, versionHash: proposalVersionPayloadDigest(f.payload) },
      event: { eventDate: "2026-12-05", guestCount: 180, roomName: "Grand Hall" },
      quote: { totalMinor: 250_000, currency: "GBP" },
      venue: { name: "TEST ONLY Trades Hall" },
      terms: TERMS,
    });
    expect(version?.documentHash).toBe(contractDocumentDigest(version?.document as StaffContractVersion["document"]));
    // The same terms again are the version already prepared.
    const again = await prepare(f);
    expect(again.status).toBe(200);
    expect(again.body.data?.id).toBe(version?.id);
  });

  it("names the number guaranteed as the accepted version kept it, and stays signed as it was", async () => {
    const f = await seedAcceptedProposal(pool, { guestsGuaranteed: 150 });
    const version = (await prepare(f)).body.data;
    expect(version?.document.event).toMatchObject({ guestCount: 180, guestsGuaranteed: 150 });
    if (version === undefined) throw new Error("no contract was prepared");
    expect((await sign(f, version)).status).toBe(201);
    // Read again, the document still agrees with the hash that was signed.
    const shown = (await read(f)).body.data?.contract;
    expect(shown).toMatchObject({ documentHash: version.documentHash, signature: { signerName: "Ada Client" } });
    expect(contractDocumentDigest(shown?.document as StaffContractVersion["document"])).toBe(version.documentHash);
    // The client guarantees another number since: the same terms are still the
    // contract that was signed, and what the client reads is what they signed.
    const moved = await pool.query("UPDATE events SET headcount_expected = 170, headcount_guaranteed = 120 WHERE id = $1", [f.proposalEventId]);
    expect(moved.rowCount).toBe(1);
    const again = await prepare(f);
    expect(again.status).toBe(200);
    expect(again.body.data?.id).toBe(version.id);
    expect((await read(f)).body.data?.contract).toMatchObject({ documentHash: version.documentHash, document: { event: { guestCount: 180, guestsGuaranteed: 150 } } });
    // And one without the number, as every contract so far is, gains no word.
    const before = await seedAcceptedProposal(pool);
    expect((await prepare(before)).body.data?.document.event).not.toHaveProperty("guestsGuaranteed");
  });

  it("binds the VAT the accepted version states, and reads back as it was signed, line by line", async () => {
    for (const quote of [QUOTE_VAT_INCLUDED, QUOTE_VAT_ADDED]) {
      const f = await seedAcceptedProposal(pool, { quote });
      const version = (await prepare(f)).body.data;
      if (version === undefined) throw new Error("no contract was prepared");
      expect(version.document.quote).toEqual(quote);
      expect((await sign(f, version)).status).toBe(201);
      // The stored document is read through its schema and hashed again: a
      // word of VAT lost on the way would make a signed contract unreadable.
      const shown = (await read(f)).body.data?.contract;
      expect(shown).toMatchObject({ documentHash: version.documentHash, signature: { signerName: "Ada Client" } });
      expect(shown?.document.quote).toEqual(quote);
      expect(contractDocumentDigest(shown?.document as StaffContractVersion["document"])).toBe(version.documentHash);
      expect((await call<StaffContractView>("GET", `/proposals/${f.proposalId}/contract`, f.staff)).body.data?.versions[0]?.document.quote).toEqual(quote);
    }
  });

  it("is signed by the typed name and the ticked statement, and the record keeps what makes it evidence", async () => {
    const f = await seedAcceptedProposal(pool);
    const version = (await prepare(f)).body.data as StaffContractVersion;
    const shown = await read(f);
    expect(shown.body.data).toMatchObject({ consentStatement: CONTRACT_CONSENT_STATEMENT, contract: { version: 1, documentHash: version.documentHash, signature: null, signable: true } });

    const signed = await sign(f, version, "  Ada Client  ");
    expect(signed.status).toBe(201);
    expect(signed.body.data?.signerName).toBe("Ada Client");
    const { rows } = await pool.query("SELECT * FROM proposal_contract_signatures WHERE contract_version_id = $1", [version.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      venue_id: f.venueId, signer_name: "Ada Client", signer_email: f.clientEmail, document_hash: version.documentHash,
      consent_statement: CONTRACT_CONSENT_STATEMENT, user_agent: BROWSER, share_token_id: f.shareTokenId, share_token_prefix: f.token.slice(0, 8),
    });
    expect((rows[0] as { signed_at: Date }).signed_at).toBeInstanceOf(Date);
    // No IP address is kept: the privacy page does not say one is.
    const columns = (await pool.query<{ column_name: string }>(
      "SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'proposal_contract_signatures'",
    )).rows.map((row) => row.column_name);
    expect(columns.some((name) => /ip|address|remote/u.test(name))).toBe(false);

    expect((await read(f)).body.data?.contract?.signature).toMatchObject({ signerName: "Ada Client" });
    const staff = await call<StaffContractView>("GET", `/proposals/${f.proposalId}/contract`, f.staff);
    expect(staff.body.data?.versions[0]?.signature).toMatchObject({
      signerName: "Ada Client", signerEmail: f.clientEmail, documentHash: version.documentHash, userAgent: BROWSER, shareTokenPrefix: f.token.slice(0, 8),
    });
  });

  it("refuses a signature without the ticked statement, a name, or on anything but the document shown", async () => {
    const f = await seedAcceptedProposal(pool);
    const version = (await prepare(f)).body.data as StaffContractVersion;
    expect((await sign(f, version, "Ada Client", { consent: false })).status).toBe(400);
    expect((await sign(f, version, "   ")).status).toBe(400);
    expect((await sign(f, version, "Ada Client", { documentHash: "0".repeat(64) })).body.code).toBe("CONTRACT_VERSION_CHANGED");
    expect((await sign(f, version, "Ada Client", { contractVersion: 2 })).body.code).toBe("CONTRACT_VERSION_CHANGED");
    expect((await sign(f, version, "Ada Client", { ipAddress: "203.0.113.9" })).status).toBe(400);
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM proposal_contract_signatures WHERE contract_version_id = $1", [version.id]);
    expect(rows[0]).toEqual({ n: 0 });
  });

  it("records only the words the signer was shown: a statement changed since the page opened is refused", async () => {
    const f = await seedAcceptedProposal(pool);
    const version = (await prepare(f)).body.data as StaffContractVersion;
    expect((await sign(f, version, "Ada Client", { consentStatement: "I agree to whatever." })).body.code).toBe("CONSENT_STATEMENT_CHANGED");
    expect((await sign(f, version, "Ada\u0000Client")).status).toBe(400);
    expect((await prepare(f, "1. Terms\u0000hidden")).status).toBe(400);
  });

  it("offers no signature the route would refuse: archived after acceptance, it reads but cannot be signed", async () => {
    const f = await seedAcceptedProposal(pool);
    const version = (await prepare(f)).body.data as StaffContractVersion;
    await pool.query("UPDATE proposals SET status = 'archived' WHERE id = $1", [f.proposalId]);
    await pool.query("INSERT INTO proposal_status_history (proposal_id, from_status, to_status) VALUES ($1, 'accepted', 'archived')", [f.proposalId]);
    expect((await read(f)).body.data?.contract).toMatchObject({ version: 1, signable: false, signature: null });
    expect((await sign(f, version)).body.code).toBe("CONTRACT_NOT_SIGNABLE");
  });

  it("keeps the first signature when the same version is signed twice, even at once", async () => {
    const f = await seedAcceptedProposal(pool);
    const version = (await prepare(f)).body.data as StaffContractVersion;
    const [a, b] = await Promise.all([sign(f, version, "Ada Client"), sign(f, version, "Someone Else")]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 201]);
    const { rows } = await pool.query<{ signer_name: string }>("SELECT signer_name FROM proposal_contract_signatures WHERE contract_version_id = $1", [version.id]);
    expect(rows).toHaveLength(1);
    const winner = a.status === 201 ? a : b;
    const loser = a.status === 201 ? b : a;
    expect(loser.body.data).toMatchObject({ signerName: winner.body.data?.signerName, already: true });
    await expect(pool.query("UPDATE proposal_contract_signatures SET signer_name = 'Changed' WHERE contract_version_id = $1", [version.id])).rejects.toThrow(/cannot be changed or removed/u);
  });

  it("makes a new version for changed terms, signed afresh; the earlier signature stays with the version it signed", async () => {
    const f = await seedAcceptedProposal(pool);
    const first = (await prepare(f)).body.data as StaffContractVersion;
    await sign(f, first);
    const second = await prepare(f, `${TERMS}\n3. Music ends at midnight.`);
    expect(second.status).toBe(201);
    expect(second.body.data?.version).toBe(2);
    expect((await read(f)).body.data?.contract).toMatchObject({ version: 2, signature: null });
    expect((await sign(f, first)).body.code).toBe("CONTRACT_VERSION_CHANGED");
    const staff = (await call<StaffContractView>("GET", `/proposals/${f.proposalId}/contract`, f.staff)).body.data;
    expect(staff?.versions.map((v) => [v.version, v.signature?.signerName ?? null])).toEqual([[2, null], [1, "Ada Client"]]);
  });

  it("refuses terms begun before a colleague's newer version, stores nothing, and names that version", async () => {
    const f = await seedAcceptedProposal(pool);
    await prepareFrom(f, 0, "1. Deposit 25%.");
    // Two people have version 1 open. The first saves; the second still has version 1 before them.
    expect((await prepareFrom(f, 1, "1. Deposit 30%.")).status).toBe(201);
    const second = await prepareFrom(f, 1, "1. Deposit 25%.\n2. Music ends at midnight.");
    expect(second.status).toBe(409);
    expect(second.body).toEqual({
      error: "Nothing was saved. Version 2 is on record now, and these terms were not begun from it, so what it says may be missing from them.",
      code: "NEWER_CONTRACT_VERSION",
      latestVersion: 2,
    });
    expect(await kept(f)).toEqual([[2, "1. Deposit 30%."], [1, "1. Deposit 25%."]]);
    // Read, and saved on purpose: begun from version 2 now.
    expect((await prepareFrom(f, 2, "1. Deposit 30%.\n2. Music ends at midnight.")).body.data?.version).toBe(3);
  });

  it("refuses them too when the client signed the newer version meanwhile: the signed version stays the contract", async () => {
    const f = await seedAcceptedProposal(pool);
    await prepareFrom(f, 0, "1. Deposit 25%.");
    const newer = (await prepareFrom(f, 1, "1. Deposit 30%.")).body.data as StaffContractVersion;
    await sign(f, newer);
    expect((await prepareFrom(f, 1, "1. Deposit 20%.")).body).toMatchObject({ code: "NEWER_CONTRACT_VERSION", latestVersion: 2 });
    expect((await read(f)).body.data?.contract).toMatchObject({ version: 2, signature: { signerName: "Ada Client" } });
  });

  it("refuses a first version begun when there was none, once a colleague has prepared one", async () => {
    const f = await seedAcceptedProposal(pool);
    await prepareFrom(f, 0, "1. Deposit 25%.");
    expect((await prepareFrom(f, 0, "1. Deposit 40%.")).body).toMatchObject({ code: "NEWER_CONTRACT_VERSION", latestVersion: 1 });
    expect(await kept(f)).toEqual([[1, "1. Deposit 25%."]]);
  });

  it("answers a save repeated after a lost answer with the version it made, though that is newer than it was begun from", async () => {
    const f = await seedAcceptedProposal(pool);
    await prepareFrom(f, 0, "1. Deposit 25%.");
    const made = await prepareFrom(f, 1, "1. Deposit 30%.");
    const again = await prepareFrom(f, 1, "1. Deposit 30%.");
    expect([again.status, again.body.data?.id]).toEqual([200, made.body.data?.id]);
    expect(await kept(f)).toHaveLength(2);
  });

  it("answers the same contract prepared again with the signature the client has put on it since", async () => {
    const f = await seedAcceptedProposal(pool);
    const made = (await prepare(f)).body.data;
    if (made === undefined) throw new Error("no contract was prepared");
    expect((await prepare(f)).body.data?.signature).toBeNull();
    expect((await sign(f, made)).status).toBe(201);
    const again = await prepare(f);
    expect([again.status, again.body.data?.id]).toEqual([200, made.id]);
    const desk = (await call<StaffContractView>("GET", `/proposals/${f.proposalId}/contract`, f.staff)).body.data?.versions[0];
    expect(again.body.data?.signature).toMatchObject({ signerName: "Ada Client", documentHash: made.documentHash });
    expect(again.body.data).toEqual(desk);
  });

  it("stores one of two saves begun from the same version and pressed at once, and refuses the other", async () => {
    const f = await seedAcceptedProposal(pool);
    await prepareFrom(f, 0, "1. Deposit 25%.");
    // Both have read version 1 as the latest and wait for the proposal, one behind the other, before it is let go.
    const waiting = async (): Promise<number> => Number((await pool.query<{ held: string }>(
      "SELECT count(*) AS held FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [connectionName])).rows[0]?.held);
    const holder = await pool.connect();
    const pressed: Promise<Reply<StaffContractVersion>>[] = [];
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM proposals WHERE id = $1 FOR UPDATE", [f.proposalId]);
      for (const terms of ["1. Deposit 30%.", "1. Deposit 35%."]) {
        pressed.push(prepareFrom(f, 1, terms));
        await expect.poll(waiting, { timeout: 10_000 }).toBe(pressed.length);
      }
      await holder.query("COMMIT");
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
      await Promise.allSettled(pressed);
    }
    const [first, second] = await Promise.all(pressed);
    expect([first?.status, second?.status], JSON.stringify([first?.body, second?.body])).toEqual([201, 409]);
    expect(second?.body.latestVersion).toBe(2);
    expect(await kept(f)).toEqual([[2, "1. Deposit 30%."], [1, "1. Deposit 25%."]]);
  }, 30_000);

  it("stores terms that do not say what they were begun from, as before", async () => {
    const f = await seedAcceptedProposal(pool);
    await prepare(f, "1. Deposit 25%.");
    await prepare(f, "1. Deposit 30%.");
    const third = await prepare(f, "1. Deposit 20%.");
    expect([third.status, third.body.data?.version]).toEqual([201, 3]);
  });

  it("goes by the newest version staff are shown when the latest one's document no longer matches its hash", async () => {
    const f = await seedAcceptedProposal(pool);
    await prepareFrom(f, 0, "1. Deposit 25%.");
    await prepareFrom(f, 1, "1. Deposit 30%.");
    // Version 3 as a damaged row: staff are shown version 2 as the latest.
    await pool.query(
      `INSERT INTO proposal_contract_versions (venue_id, proposal_id, version, proposal_version, proposal_version_hash, document, document_hash, created_by, created_by_label)
       SELECT venue_id, proposal_id, 3, proposal_version, proposal_version_hash, document, $2, created_by, created_by_label
       FROM proposal_contract_versions WHERE proposal_id = $1 AND version = 2`,
      [f.proposalId, "0".repeat(64)],
    );
    expect((await prepareFrom(f, 1, "1. Deposit 20%.")).body).toMatchObject({ code: "NEWER_CONTRACT_VERSION", latestVersion: 2 });
    expect((await prepareFrom(f, 2, "1. Deposit 20%.")).body.data?.version).toBe(4);
    // Begun from a version no longer shown, above every one that is: nothing newer is put aside.
    expect((await prepareFrom(f, 9, "1. Deposit 15%.")).body.data?.version).toBe(5);
  });

  it("is prepared from the accepted version even after a platform admin saves another on the accepted proposal", async () => {
    const f = await seedAcceptedProposal(pool);
    const later = { ...f.payload, title: "A version nobody accepted" };
    await pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 2, $2, $3)", [f.proposalId, JSON.stringify(later), proposalVersionPayloadDigest(later)]);
    await pool.query("UPDATE proposals SET current_version = 2 WHERE id = $1", [f.proposalId]);
    const made = (await prepare(f, TERMS, f.platformAdmin)).body.data;
    expect(made?.document.proposal).toEqual({ title: "Autumn gala, Grand Hall", version: 1, versionHash: proposalVersionPayloadDigest(f.payload) });
    expect((await call("POST", `/proposals/${f.proposalId}/contract`, f.staff, { terms: TERMS, version: 2 })).body.code).toBe("PROPOSAL_VERSION_CHANGED");
  });

  it("is prepared and read only by the venue's own commercial team", async () => {
    const f = await seedAcceptedProposal(pool);
    await prepare(f);
    for (const headers of [f.otherStaff, f.hallkeeper]) {
      expect((await call("GET", `/proposals/${f.proposalId}/contract`, headers)).status).toBe(403);
      expect((await prepare(f, TERMS, headers)).status).toBe(403);
    }
    expect((await call("GET", `/proposals/${f.proposalId}/contract`)).status).toBe(401);
    expect((await call("GET", "/proposal-share/not-a-real-token-but-long-enough-to-pass-the-shape/contract")).status).toBe(404);
  });

  it("waits for acceptance", async () => {
    const sent = await seedAcceptedProposal(pool, { status: "sent" });
    expect((await prepare(sent)).body.code).toBe("NOT_ACCEPTED");
    expect((await read(sent)).status).toBe(404);
  });

  it("is prepared for a client the venue has no email for, by the name they accepted under, and is not signed on the link", async () => {
    const f = await seedAcceptedProposal(pool);
    await pool.query("UPDATE proposals SET enquiry_id = NULL WHERE id = $1", [f.proposalId]);
    const made = await prepare(f);
    expect(made.status).toBe(201);
    expect(made.body.data?.document.client).toEqual({ name: "Ada Client", email: null });
    expect((await read(f)).body.data?.contract).toMatchObject({ version: 1, signature: null, signable: false });
    // Pressed all the same, from a page open since before: refused, and nothing is kept without the address it records.
    expect((await sign(f, made.body.data as StaffContractVersion)).body.code).toBe("CONTRACT_NOT_SIGNABLE");
    const { rows } = await pool.query("SELECT count(*)::int AS n FROM proposal_contract_signatures WHERE contract_version_id = $1", [made.body.data?.id]);
    expect(rows[0]).toEqual({ n: 0 });
  });

  it("is not prepared with nobody to name in it", async () => {
    const f = await seedAcceptedProposal(pool);
    await pool.query("UPDATE proposals SET enquiry_id = NULL, accepted_name = NULL WHERE id = $1", [f.proposalId]);
    expect((await prepare(f)).body.code).toBe("CLIENT_UNKNOWN");
    expect((await read(f)).body.data).toEqual({ consentStatement: CONTRACT_CONSENT_STATEMENT, contract: null });
  });
});
