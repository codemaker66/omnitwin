import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { Client, type Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CONTRACT_CONSENT_STATEMENT,
  type ClientContractView,
  type DeskAgreement,
  type ProposalAgreement,
  type StaffContractView,
  type VenueContractTerms,
} from "@omnitwin/types";
import { proposalContractRoutes, proposalShareContractRoutes } from "../routes/contracts.js";
import { proposalRoutes, proposalShareRoutes, publicProposalRoutes } from "../routes/proposals.js";
import { proposalAgreementRoutes, venueContractTermsRoutes } from "../routes/recorded-agreements.js";
import { agreementNoticeWords } from "../services/contracts.js";
import { addColleague, openPaymentsDatabase, paymentsTestUrl, seedAcceptedProposal, type AcceptedProposalFixture } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// An agreement that prepares itself as the client accepts, from the terms the
// venue keeps once (T-1115), through the real routes on migrated PostgreSQL:
//
//   - the terms are changed by the venue's administrator or manager alone, and
//     never over a colleague's words unseen;
//   - every way a proposal becomes accepted prepares the agreement: the
//     client's page, the link from before it, the team's move, and an
//     acceptance the team writes down;
//   - whatever goes wrong with the agreement, the acceptance stands, and the
//     desk and the team's notice say why there is none;
//   - where the version accepted has no price, none prepares itself, is
//     missed or is counted, until a colleague prepares one;
//   - an agreement on record is never replaced;
//   - the desk counts those that nobody has signed, by one rule.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

interface Reply<T> { readonly status: number; readonly body: { readonly data?: T; readonly code?: string; readonly error?: string; readonly details?: unknown } }
interface DeskRow { readonly id: string; readonly status: string; readonly agreement: DeskAgreement | null }
interface DeskBody { readonly data: readonly DeskRow[]; readonly meta: { readonly total: number }; readonly agreementsUnsigned: number }

const TERMS = "1. A deposit of 25% secures the date.\n2. Cancellation within 90 days of the event forfeits the deposit.";

describe.skipIf(paymentsTestUrl === undefined)("the agreement that prepares itself, on migrated PostgreSQL", () => {
  let pool: Pool;
  let server: FastifyInstance;
  const connectionName = `on_acceptance_${randomUUID().replaceAll("-", "")}`;
  // The older share-code path retires on a date; these cases use it as it stands until then.
  const sunset = process.env["LEGACY_PROPOSAL_SHARE_CODE_SUNSET"];

  beforeAll(async () => {
    process.env["LEGACY_PROPOSAL_SHARE_CODE_SUNSET"] = "2099-01-01T00:00:00.000Z";
    const opened = await openPaymentsDatabase(connectionName);
    pool = opened.pool;
    server = Fastify();
    await server.register(proposalRoutes, { db: opened.db, prefix: "/proposals" });
    await server.register(proposalShareRoutes, { db: opened.db, prefix: "/proposal-share" });
    await server.register(publicProposalRoutes, { db: opened.db, prefix: "/public" });
    await server.register(proposalContractRoutes, { db: opened.db, prefix: "/proposals" });
    await server.register(proposalShareContractRoutes, { db: opened.db, prefix: "/proposal-share" });
    await server.register(proposalAgreementRoutes, { db: opened.db, prefix: "/proposals" });
    await server.register(venueContractTermsRoutes, { db: opened.db, prefix: "/venues" });
    await server.ready();
  }, 180_000);

  afterAll(async () => {
    if (sunset === undefined) delete process.env["LEGACY_PROPOSAL_SHARE_CODE_SUNSET"];
    else process.env["LEGACY_PROPOSAL_SHARE_CODE_SUNSET"] = sunset;
    await server?.close();
    await pool?.end();
  });

  async function call<T>(method: "GET" | "POST" | "PUT", url: string, headers: Record<string, string> = {}, payload?: unknown): Promise<Reply<T>> {
    const res = await server.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }) });
    return { status: res.statusCode, body: res.body === "" ? {} : res.json() };
  }

  const save = (venueId: string, headers: Record<string, string>, body: unknown) => call<VenueContractTerms>("PUT", `/venues/${venueId}/contract-terms`, headers, body);
  const readTerms = (venueId: string, headers: Record<string, string>) => call<VenueContractTerms>("GET", `/venues/${venueId}/contract-terms`, headers);
  /** A proposal its client has, at a venue that keeps these terms, or none. */
  async function sentProposal(terms: string | null = TERMS, priced: { readonly withoutQuote?: boolean; readonly totalMinor?: number } = {}): Promise<AcceptedProposalFixture> {
    const f = await seedAcceptedProposal(pool, { status: "sent", ...priced });
    if (terms !== null) {
      const manager = await addColleague(pool, f.venueId, "manager", "Ada Example");
      expect((await save(f.venueId, manager.headers, { terms, revision: 0 })).status).toBe(200);
    }
    return f;
  }
  const onTheLink = (f: AcceptedProposalFixture, name = "Ada Client") =>
    call("POST", `/proposal-share/${f.token}/approve`, {}, { authorName: name, version: 1 });
  const agreementOf = async (f: AcceptedProposalFixture): Promise<ProposalAgreement> => {
    const res = await call<ProposalAgreement>("GET", `/proposals/${f.proposalId}/agreement`, f.staff);
    if (res.body.data === undefined) throw new Error(`the agreement was not read: ${JSON.stringify(res)}`);
    return res.body.data;
  };
  const versionsOf = async (f: AcceptedProposalFixture) => (await call<StaffContractView>("GET", `/proposals/${f.proposalId}/contract`, f.staff)).body.data?.versions ?? [];
  const desk = async (f: AcceptedProposalFixture, query = ""): Promise<DeskBody> => {
    const res = await server.inject({ method: "GET", url: `/proposals/desk${query}`, headers: f.staff });
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  };
  async function standing(f: AcceptedProposalFixture): Promise<{ readonly status: string; readonly accepted_name: string | null; readonly sent_version: number | null }> {
    const { rows } = await pool.query<{ status: string; accepted_name: string | null; sent_version: number | null }>(
      "SELECT status, accepted_name, sent_version FROM proposals WHERE id = $1", [f.proposalId]);
    if (rows[0] === undefined) throw new Error("no such proposal");
    return rows[0];
  }
  /** What the team was told, whichever of the two records its event gave it. */
  async function told(f: AcceptedProposalFixture): Promise<readonly string[]> {
    const { rows } = await pool.query<{ said: string }>(
      `SELECT DISTINCT summary AS said FROM event_plan_changes WHERE proposal_id = $1
       UNION SELECT DISTINCT body FROM event_plan_notifications WHERE venue_id = $2`, [f.proposalId, f.venueId]);
    return rows.map(({ said }) => said);
  }
  const READY = agreementNoticeWords({ state: "ready", onLink: true });

  describe("the venue's own terms", () => {
    it("are kept once, with who saved them last, and read by the whole commercial team", async () => {
      const f = await seedAcceptedProposal(pool);
      expect((await readTerms(f.venueId, f.staff)).body.data).toEqual({ terms: null, revision: 0, updatedAt: null, updatedBy: null });
      const manager = await addColleague(pool, f.venueId, "manager", "Ada Example");
      const saved = await save(f.venueId, manager.headers, { terms: `  ${TERMS}\n`, revision: 0 });
      expect(saved.body.data).toMatchObject({ terms: TERMS, revision: 1, updatedBy: "Ada Example" });
      const read = await readTerms(f.venueId, f.staff);
      expect(read.body.data).toEqual(saved.body.data);
      expect((await save(f.venueId, manager.headers, { terms: "1. New terms.", revision: 1 })).body.data).toMatchObject({ terms: "1. New terms.", revision: 2 });
      // Taken away again: no agreement prepares itself from here on.
      expect((await save(f.venueId, manager.headers, { terms: "  ", revision: 2 })).body.data).toMatchObject({ terms: null, revision: 3 });
    });

    it("are changed by the venue's administrator or manager alone, and another venue's people are told there is nothing here", async () => {
      const f = await seedAcceptedProposal(pool);
      const admin = await addColleague(pool, f.venueId, "admin", "Ada Example");
      const sales = await addColleague(pool, f.venueId, "sales", "Bo Example");
      const theirManager = await addColleague(pool, f.otherVenueId, "manager", "Cy Example");
      for (const headers of [sales.headers, f.staff, f.hallkeeper]) expect((await save(f.venueId, headers, { terms: TERMS, revision: 0 })).status).toBe(403);
      expect((await readTerms(f.venueId, f.hallkeeper)).status).toBe(403);
      const nowhere = await save(randomUUID(), theirManager.headers, { terms: TERMS, revision: 0 });
      expect(await save(f.venueId, theirManager.headers, { terms: TERMS, revision: 0 })).toEqual(nowhere);
      expect([nowhere.status, nowhere.body.code]).toEqual([404, "VENUE_NOT_FOUND"]);
      expect(await readTerms(f.venueId, theirManager.headers)).toEqual(nowhere);
      expect((await readTerms(f.venueId, {})).status).toBe(401);
      expect((await readTerms(f.venueId, admin.headers)).body.data?.revision).toBe(0);
      expect((await save(f.venueId, admin.headers, { terms: TERMS, revision: 0 })).status).toBe(200);
    });

    it("are never saved over a colleague's words unseen: the second is told what stands, and nothing is changed", async () => {
      const f = await seedAcceptedProposal(pool);
      const manager = await addColleague(pool, f.venueId, "manager", "Ada Example");
      const admin = await addColleague(pool, f.venueId, "admin", "Bo Example");
      const both = await Promise.all([save(f.venueId, manager.headers, { terms: "1. Hers.", revision: 0 }), save(f.venueId, admin.headers, { terms: "1. His.", revision: 0 })]);
      expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
      const kept = (await readTerms(f.venueId, f.staff)).body.data;
      const refused = both.find(({ status }) => status === 409);
      expect(refused?.body).toMatchObject({ code: "CONTRACT_TERMS_CHANGED_SINCE_SEEN", details: kept });
      expect((await save(f.venueId, admin.headers, { terms: "1. Agreed by both.", revision: 1 })).status).toBe(200);
      expect((await save(f.venueId, manager.headers, { terms: "1. Hers again.", revision: 1 })).status).toBe(409);
      // The save whose answer was lost, sent again: saved, and counted once.
      const again = await save(f.venueId, admin.headers, { terms: "1. Agreed by both.", revision: 1 });
      expect([again.status, again.body.data?.revision]).toEqual([200, 2]);
    });

    it("are at most as long as an agreement's own, and hold nothing PostgreSQL cannot store", async () => {
      const f = await seedAcceptedProposal(pool);
      const manager = await addColleague(pool, f.venueId, "manager", "Ada Example");
      expect((await save(f.venueId, manager.headers, { terms: "x".repeat(20_001), revision: 0 })).status).toBe(400);
      expect((await save(f.venueId, manager.headers, { terms: "1.\u0000", revision: 0 })).status).toBe(400);
      expect((await save(f.venueId, manager.headers, { terms: TERMS })).status).toBe(400);
      expect((await save(f.venueId, manager.headers, { terms: "x".repeat(20_000), revision: 0 })).status).toBe(200);
    });

    it("change no agreement that is on record", async () => {
      const f = await sentProposal();
      await onTheLink(f);
      const manager = await addColleague(pool, f.venueId, "manager", "Ada Example");
      await save(f.venueId, manager.headers, { terms: "1. Other terms.", revision: 1 });
      expect((await versionsOf(f)).map(({ version, document }) => [version, document.terms])).toEqual([[1, TERMS]]);
    });
  });

  describe("prepared as the client accepts", () => {
    it("on their link: there for them to sign at once, and the team is told so", async () => {
      const f = await sentProposal();
      expect((await onTheLink(f)).body.data).toEqual({ status: "accepted" });
      // Read before the signing, which tells the team something of its own.
      expect(await told(f)).toEqual([`Version 1. ${READY}`]);
      const contract = (await call<ClientContractView>("GET", `/proposal-share/${f.token}/contract`)).body.data?.contract;
      expect(contract).toMatchObject({ version: 1, signature: null, signable: true, document: { terms: TERMS, client: { name: "Ada Client", email: f.clientEmail } } });
      const signed = await call("POST", `/proposal-share/${f.token}/contract/sign`, {}, {
        contractVersion: 1, documentHash: contract?.documentHash, signerName: "Ada Client", consent: true, consentStatement: CONTRACT_CONSENT_STATEMENT,
      });
      expect(signed.status).toBe(201);
      expect((await versionsOf(f))[0]).toMatchObject({ createdByLabel: null, signature: { signerName: "Ada Client" } });
    });

    it("on the link from before it", async () => {
      const f = await sentProposal();
      const code = Array.from({ length: 6 }, () => "abcdefghjkmnpqrstuvwxyz"[Math.floor(Math.random() * 23)] ?? "a").join("");
      await pool.query("UPDATE proposals SET share_code = $2 WHERE id = $1", [f.proposalId, code]);
      const answered = await call("POST", `/public/proposals/${code}/respond`, {}, { action: "accept", version: 1 });
      expect(answered.status, JSON.stringify(answered.body)).toBe(200);
      expect((await agreementOf(f)).agreement).toMatchObject({ state: "to_sign", version: 1, onLink: true });
      expect(await told(f)).toEqual([`Version 1. ${READY}`]);
    });

    it("by the team's own move, under the name of the colleague who made it", async () => {
      const f = await sentProposal();
      expect((await call("POST", `/proposals/${f.proposalId}/transition`, f.staff, { status: "accepted", version: 1 })).status).toBe(200);
      expect((await versionsOf(f))[0]?.createdByLabel).toMatch(/^staff-.+@example\.test$/u);
      expect(await told(f)).toEqual([`Autumn gala moved from sent to accepted. ${READY}`]);
    });

    it("once, when the client presses Accept twice at once", async () => {
      const f = await sentProposal();
      const both = await Promise.all([onTheLink(f), onTheLink(f)]);
      expect(both.map(({ status }) => status)).toEqual([200, 200]);
      expect(await versionsOf(f)).toHaveLength(1);
    });

    it("for a client the venue has no email for, by the name they gave: to be signed on paper, not on the link", async () => {
      const f = await sentProposal();
      await pool.query("UPDATE proposals SET enquiry_id = NULL WHERE id = $1", [f.proposalId]);
      await onTheLink(f, "Ada Client");
      expect((await agreementOf(f)).agreement).toMatchObject({ state: "to_sign", onLink: false, toSign: true });
      expect(await told(f)).toEqual([`Version 1. ${agreementNoticeWords({ state: "ready", onLink: false })}`]);
    });
  });

  describe("never at the cost of the client's yes", () => {
    it("where the venue keeps no terms: accepted, none prepared, and everybody who looks is told why", async () => {
      const f = await sentProposal(null);
      expect((await onTheLink(f)).status).toBe(200);
      expect(await standing(f)).toEqual({ status: "accepted", accepted_name: "Ada Client", sent_version: 1 });
      expect((await agreementOf(f)).agreement).toMatchObject({ state: "not_prepared", why: "no_terms", toSign: false });
      expect((await call<ClientContractView>("GET", `/proposal-share/${f.token}/contract`)).body.data?.contract).toBeNull();
      expect(await told(f)).toEqual([`Version 1. ${agreementNoticeWords({ state: "none", why: "no_terms" })}`]);
    });

    it("where nobody is named, not even by the acceptance", async () => {
      const f = await sentProposal();
      await pool.query("UPDATE proposals SET enquiry_id = NULL WHERE id = $1", [f.proposalId]);
      expect((await call("POST", `/proposals/${f.proposalId}/transition`, f.staff, { status: "accepted" })).status).toBe(200);
      expect((await agreementOf(f)).agreement).toMatchObject({ state: "not_prepared", why: "no_client", toSign: true });
      expect(await told(f)).toEqual([`Autumn gala moved from sent to accepted. ${agreementNoticeWords({ state: "none", why: "no_client" })}`]);
    });

    it("where the accepted version cannot be read", async () => {
      const f = await sentProposal();
      await pool.query("UPDATE proposal_versions SET payload = '{}' WHERE proposal_id = $1", [f.proposalId]);
      expect((await onTheLink(f)).status).toBe(200);
      expect((await standing(f)).status).toBe("accepted");
      expect((await agreementOf(f)).agreement).toMatchObject({ state: "not_prepared", why: "not_yet" });
      expect(await told(f)).toEqual([`Version 1. ${agreementNoticeWords({ state: "none", why: "failed" })}`]);
    });

    it("where the database refuses the agreement itself: accepted all the same, and one press prepares it afterwards", async () => {
      const f = await sentProposal();
      const name = `refuse_agreement_${randomUUID().replaceAll("-", "")}`;
      await pool.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'no agreement is stored'; END $$`);
      await pool.query(`CREATE TRIGGER ${name} BEFORE INSERT ON proposal_contract_versions FOR EACH ROW WHEN (NEW.proposal_id = '${f.proposalId}') EXECUTE FUNCTION ${name}()`);
      try {
        expect((await onTheLink(f)).body.data).toEqual({ status: "accepted" });
      } finally {
        await pool.query(`DROP TRIGGER ${name} ON proposal_contract_versions`);
        await pool.query(`DROP FUNCTION ${name}()`);
      }
      const history = await pool.query("SELECT to_status FROM proposal_status_history WHERE proposal_id = $1", [f.proposalId]);
      expect(history.rows).toEqual([{ to_status: "accepted" }]);
      const view = await agreementOf(f);
      expect(view.agreement).toMatchObject({ state: "not_prepared", why: "not_yet", toSign: true });
      const made = await call("POST", `/proposals/${f.proposalId}/contract`, f.staff, { terms: view.venueTerms, version: 1, basedOn: 0 });
      expect(made.status).toBe(201);
      expect((await agreementOf(f)).agreement?.state).toBe("to_sign");
    });
  });

  describe("where the version accepted has no price", () => {
    /** The first screen's number, the desk's own list and the row: how many are counted, how many listed, and what the row says. */
    const onTheDesk = async (f: AcceptedProposalFixture) => {
      const [all, unsigned] = [await desk(f), await desk(f, "?agreement=unsigned")];
      expect(unsigned.agreementsUnsigned).toBe(all.agreementsUnsigned);
      expect(unsigned.data).toHaveLength(unsigned.meta.total);
      const row = all.data.find(({ id }) => id === f.proposalId)?.agreement;
      return { counted: all.agreementsUnsigned, listed: unsigned.meta.total, state: row?.state, why: row?.why, toSign: row?.toSign };
    };
    /** A draft the team saved after the version their client accepted. */
    const draftSince = async (f: AcceptedProposalFixture, quote: unknown): Promise<void> => {
      await pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 2, $2, repeat('a', 64))", [f.proposalId, JSON.stringify({ ...f.payload, quote })]);
      await pool.query("UPDATE proposals SET current_version = 2 WHERE id = $1", [f.proposalId]);
    };
    const NOTHING_MISSING = { counted: 0, listed: 0, state: "not_prepared", why: "no_price", toSign: false };
    const TO_SIGN = { counted: 1, listed: 1, state: "to_sign", why: null, toSign: true };

    it.each([["no quote", { withoutQuote: true }], ["a quote of nought", { totalMinor: 0 }]] as const)(
      "%s: none prepares itself, none is missed or counted, and one a colleague prepares is waited for like every other", async (_what, priced) => {
        const f = await sentProposal(TERMS, priced);
        expect((await onTheLink(f)).body.data).toEqual({ status: "accepted" });
        expect(await versionsOf(f)).toEqual([]);
        expect(await onTheDesk(f)).toEqual(NOTHING_MISSING);
        expect(await told(f)).toEqual([`Version 1. ${agreementNoticeWords({ state: "none", why: "no_price" })}`]);

        // The panel says why, and offers the venue's own terms for one all the same.
        const view = await agreementOf(f);
        expect(view).toMatchObject({ agreement: { state: "not_prepared", why: "no_price" }, venueTerms: TERMS, toRecord: null });
        const made = await call("POST", `/proposals/${f.proposalId}/contract`, f.staff, { terms: view.venueTerms, version: 1, basedOn: 0 });
        expect(made.status, JSON.stringify(made.body)).toBe(201);
        expect(await onTheDesk(f)).toEqual(TO_SIGN);
        const { today, toRecord } = await agreementOf(f);
        const recorded = await call("POST", `/proposals/${f.proposalId}/contract/signature`, { ...f.staff, "idempotency-key": randomUUID() },
          { ...toRecord, how: "paper", signedOn: today, note: null });
        expect(recorded.status, JSON.stringify(recorded.body)).toBe(201);
        expect(await onTheDesk(f)).toEqual({ counted: 0, listed: 0, state: "recorded", why: null, toSign: false });
      });

    it("is the reason given at a venue that keeps no terms too", async () => {
      const f = await sentProposal(null, { withoutQuote: true });
      await onTheLink(f);
      expect(await onTheDesk(f)).toEqual(NOTHING_MISSING);
    });

    it("goes by the version the client accepted, not by a draft saved since", async () => {
      const plan = await sentProposal(TERMS, { withoutQuote: true });
      await onTheLink(plan);
      await draftSince(plan, { quoteId: null, currency: "GBP", lineItems: [{ description: "Grand Hall hire", quantity: 1, unitAmountMinor: 9_900, lineTotalMinor: 9_900 }], subtotalMinor: 9_900, totalMinor: 9_900 });
      expect(await onTheDesk(plan)).toEqual(NOTHING_MISSING);

      // The other way round: terms kept only after the client's yes, so that none was prepared.
      const quoted = await sentProposal(null);
      await onTheLink(quoted);
      const manager = await addColleague(pool, quoted.venueId, "manager", "Ada Example");
      expect((await save(quoted.venueId, manager.headers, { terms: TERMS, revision: 0 })).status).toBe(200);
      await draftSince(quoted, null);
      expect(await onTheDesk(quoted)).toEqual({ counted: 1, listed: 1, state: "not_prepared", why: "not_yet", toSign: true });
    });

    it("still counts one whose accepted version cannot be read, whatever it seems to hold", async () => {
      const f = await sentProposal(TERMS, { withoutQuote: true });
      await pool.query("UPDATE proposal_versions SET payload = '{\"quote\": null}' WHERE proposal_id = $1", [f.proposalId]);
      await pool.query("UPDATE proposals SET status = 'accepted', accepted_name = 'Ada Client' WHERE id = $1", [f.proposalId]);
      expect(await onTheDesk(f)).toEqual({ counted: 1, listed: 1, state: "not_prepared", why: "not_yet", toSign: true });
    });

    it("does not count one whose agreement is for a version with a price that was accepted before it", async () => {
      const f = await sentProposal();
      await onTheLink(f);
      await draftSince(f, null);
      await pool.query("UPDATE proposals SET status = 'sent', sent_version = 2, accepted_name = NULL WHERE id = $1", [f.proposalId]);
      expect((await call("POST", `/proposals/${f.proposalId}/transition`, f.staff, { status: "accepted", version: 2 })).status).toBe(200);
      expect(await onTheDesk(f)).toEqual(NOTHING_MISSING);
      expect((await versionsOf(f)).map(({ proposalVersion }) => proposalVersion)).toEqual([1]);
    });

    it("is asked of the database once for the agreements and once for the deposits, however many proposals the desk lists", async () => {
      const f = await sentProposal(TERMS, { withoutQuote: true });
      await onTheLink(f);
      const asked = async (): Promise<number> => {
        const query = vi.spyOn(Client.prototype, "query");
        try {
          await desk(f);
          return query.mock.calls.filter(([said]) => JSON.stringify(said).includes("jsonb_typeof")).length;
        } finally {
          query.mockRestore();
        }
      };
      const before = await asked();
      for (let index = 0; index < 3; index += 1) {
        const id = randomUUID();
        await pool.query("INSERT INTO proposals (id, venue_id, title, status, current_version, sent_version, sent_at) SELECT $1, venue_id, title, status, 1, 1, sent_at FROM proposals WHERE id = $2", [id, f.proposalId]);
        await pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) SELECT $1, 1, payload, source_hash FROM proposal_versions WHERE proposal_id = $2", [id, f.proposalId]);
      }
      expect([before, await asked()]).toEqual([2, 2]);
      expect((await desk(f)).data.map(({ agreement }) => agreement?.why)).toEqual(["no_price", "no_price", "no_price", "no_price"]);
    });
  });

  it("answers for the contract with its agreement, as the contract's own route does", async () => {
    const f = await sentProposal();
    await onTheLink(f);
    const own = (await call<StaffContractView>("GET", `/proposals/${f.proposalId}/contract`, f.staff)).body.data;
    expect(own?.versions).toHaveLength(1);
    expect((await agreementOf(f)).contract).toEqual(own);
  });

  it("never replaces an agreement on record: accepted a second time, the first one stays, and the desk says it is for an earlier version", async () => {
    const f = await sentProposal();
    await onTheLink(f);
    // An administrator's override puts it back with the client on a newer version.
    await pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) SELECT proposal_id, 2, payload, source_hash FROM proposal_versions WHERE proposal_id = $1", [f.proposalId]);
    await pool.query("UPDATE proposals SET status = 'sent', current_version = 2, sent_version = 2, accepted_name = NULL WHERE id = $1", [f.proposalId]);
    await call("POST", `/proposals/${f.proposalId}/transition`, f.staff, { status: "accepted", version: 2 });
    expect((await versionsOf(f)).map(({ version, proposalVersion }) => [version, proposalVersion])).toEqual([[1, 1]]);
    expect((await agreementOf(f)).agreement).toMatchObject({ state: "not_prepared", why: "older_version", toSign: true });
    expect(await told(f)).toContain(`Autumn gala moved from sent to accepted. ${agreementNoticeWords({ state: "none", why: "older_version" })}`);
  });

  it.each(["on their link", "on paper"])("says that an agreement signed %s is signed already, when its version is accepted a second time", async (way) => {
    const f = await sentProposal();
    await onTheLink(f);
    const [version] = await versionsOf(f);
    const about = { contractVersion: 1, documentHash: version?.documentHash, signerName: "Ada Client" };
    const signed = way === "on paper"
      ? await call("POST", `/proposals/${f.proposalId}/contract/signature`, { ...f.staff, "idempotency-key": randomUUID() }, { ...about, how: "paper", signedOn: (await agreementOf(f)).today, note: null })
      : await call("POST", `/proposal-share/${f.token}/contract/sign`, {}, { ...about, consent: true, consentStatement: CONTRACT_CONSENT_STATEMENT });
    expect(signed.status, JSON.stringify(signed.body)).toBe(201);
    // An administrator's override puts it back with the client on the same version.
    await pool.query("UPDATE proposals SET status = 'sent', accepted_name = NULL WHERE id = $1", [f.proposalId]);
    expect((await call("POST", `/proposals/${f.proposalId}/transition`, f.staff, { status: "accepted", version: 1 })).status).toBe(200);
    expect(await versionsOf(f)).toHaveLength(1);
    expect((await agreementOf(f)).agreement).toMatchObject({ state: way === "on paper" ? "recorded" : "signed", toSign: false });
    expect(await told(f)).toContain("Autumn gala moved from sent to accepted. The agreement for this version is signed already.");
  });

  describe("an acceptance the team writes down", () => {
    const accept = (f: AcceptedProposalFixture, over: Record<string, unknown> = {}, headers = f.staff) =>
      call<DeskRow>("POST", `/proposals/${f.proposalId}/acceptance`, headers, { version: 1, acceptedBy: "Ada Client", how: "phone", acceptedOn: "2026-03-02", note: null, ...over });
    interface HistoryLine {
      readonly from_status: string; readonly to_status: string; readonly note: string | null;
      readonly accepted_how: string | null; readonly accepted_on: string | null; readonly by_staff: boolean;
    }
    const history = async (f: AcceptedProposalFixture): Promise<readonly HistoryLine[]> => (await pool.query<HistoryLine>(
      "SELECT from_status, to_status, note, accepted_how, accepted_on::text AS accepted_on, changed_by IS NOT NULL AS by_staff FROM proposal_status_history WHERE proposal_id = $1 ORDER BY created_at", [f.proposalId])).rows;

    it("keeps who, how, which day and who wrote it, on the version that was sent, and prepares the agreement", async () => {
      const f = await sentProposal();
      const res = await accept(f, { acceptedBy: " Ada Client ", note: "Rang at noon" });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.data?.status).toBe("accepted");
      expect(await standing(f)).toEqual({ status: "accepted", accepted_name: "Ada Client", sent_version: 1 });
      expect(await history(f)).toEqual([{ from_status: "sent", to_status: "accepted", note: "Rang at noon", accepted_how: "phone", accepted_on: "2026-03-02", by_staff: true }]);
      expect((await agreementOf(f)).agreement).toMatchObject({ state: "to_sign", version: 1 });
      // The notice says how and what follows; who accepted is on the proposal.
      expect(await told(f)).toEqual([`Autumn gala, version 1: accepted by phone. ${READY}`]);
    });

    it("is the venue's own record on the client's page and in its preview, with the way and both days, and no colleague's name", async () => {
      const f = await sentProposal();
      await accept(f);
      const { rows: [line] } = await pool.query<{ created_at: Date }>("SELECT created_at FROM proposal_status_history WHERE proposal_id = $1 AND to_status = 'accepted'", [f.proposalId]);
      // `by` is who pressed Accept: a page from before this puts nobody's name to it.
      const shown = {
        by: null, at: "2026-03-02T12:00:00.000Z",
        recorded: { by: "Ada Client", how: "phone", on: "2026-03-02", at: line?.created_at.toISOString() },
      };
      const theirs = async () => await call<{ accepted: unknown }>("GET", `/proposal-share/${f.token}`);
      const page = await theirs();
      expect(page.body.data?.accepted).toEqual(shown);
      expect((await call<{ accepted: unknown }>("GET", `/proposals/${f.proposalId}/preview`, f.staff)).body.data?.accepted).toEqual(shown);
      const { rows: [colleague] } = await pool.query<{ id: string; name: string; email: string }>(
        "SELECT u.id, u.name, u.email FROM users u JOIN proposal_status_history h ON h.changed_by = u.id WHERE h.proposal_id = $1 AND h.to_status = 'accepted'", [f.proposalId]);
      for (const own of [colleague?.id, colleague?.name, colleague?.email]) {
        expect(own).toBeTruthy();
        expect(JSON.stringify(page.body)).not.toContain(own);
      }
      // Archived since, their link still says the same.
      await pool.query("UPDATE proposals SET status = 'archived' WHERE id = $1", [f.proposalId]);
      await pool.query("INSERT INTO proposal_status_history (proposal_id, from_status, to_status) VALUES ($1, 'accepted', 'archived')", [f.proposalId]);
      expect((await theirs()).body.data?.accepted).toEqual(shown);
    });

    it("names the colleague who wrote it down in the desk's history, for as long as they have an account here", async () => {
      const f = await sentProposal();
      await accept(f);
      const itsLine = async () => (await call<readonly Record<string, unknown>[]>("GET", `/proposals/${f.proposalId}/history`, f.staff)).body.data?.find((line) => line["toStatus"] === "accepted");
      const { rows: [colleague] } = await pool.query<{ name: string }>(
        "SELECT COALESCE(u.display_name, u.name) AS name FROM users u JOIN proposal_status_history h ON h.changed_by = u.id WHERE h.proposal_id = $1 AND h.to_status = 'accepted'", [f.proposalId]);
      expect(colleague?.name).toBeTruthy();
      expect(await itsLine()).toMatchObject({ changedByName: colleague?.name, acceptedHow: "phone", acceptedOn: "2026-03-02" });
      await pool.query("UPDATE proposal_status_history SET changed_by = NULL WHERE proposal_id = $1", [f.proposalId]);
      expect(await itsLine()).toMatchObject({ changedByName: null, acceptedHow: "phone", acceptedOn: "2026-03-02" });
    });

    it("leaves the client's own acceptance, and one marked before the way was kept, reading as they did", async () => {
      const f = await sentProposal();
      await onTheLink(f);
      expect(await history(f)).toMatchObject([{ to_status: "accepted", accepted_how: null, accepted_on: null, by_staff: false }]);
      const own = await call<{ accepted: unknown }>("GET", `/proposal-share/${f.token}`);
      expect(own.body.data?.accepted).toEqual({ by: "Ada Client", at: expect.any(String) as string });

      const marked = await sentProposal();
      expect((await call("POST", `/proposals/${marked.proposalId}/transition`, marked.staff, { status: "accepted", version: 1 })).status).toBe(200);
      const before = await call<{ accepted: unknown }>("GET", `/proposal-share/${marked.token}`);
      expect(before.body.data?.accepted).toEqual({ by: null, at: expect.any(String) as string });
    });

    it("is written once when the answer was lost and the same press comes again", async () => {
      const f = await sentProposal();
      const press = { note: " Rang at noon " };
      await accept(f, press);
      expect((await accept(f, press)).status).toBe(200);
      expect(await history(f)).toHaveLength(1);
      expect(await told(f)).toHaveLength(1);
      expect((await accept(f, { ...press, acceptedBy: "Somebody Else" })).body.code).toBe("PROPOSAL_STATUS_CHANGED");
      // Nor is a note that is not on record answered as though it were.
      expect((await accept(f, { note: "Rang at noon, and wants the piano" })).body.code).toBe("PROPOSAL_STATUS_CHANGED");
      expect(await history(f)).toMatchObject([{ note: "Rang at noon" }]);
    });

    it("never replaces what the client did meanwhile, and is never put on a version they were not sent", async () => {
      const f = await sentProposal();
      expect((await accept(f, { version: 2 })).body.code).toBe("PROPOSAL_VERSION_CHANGED");
      await onTheLink(f, "Ada Herself");
      expect((await accept(f)).body.code).toBe("PROPOSAL_STATUS_CHANGED");
      expect((await standing(f)).accepted_name).toBe("Ada Herself");
      expect(await history(f)).toHaveLength(1);
    });

    it("takes no day that is still to come, no blank name, no other way, and no note that passes for a record", async () => {
      const f = await sentProposal();
      const ahead = await accept(f, { acceptedOn: "2099-01-01" });
      expect([ahead.status, ahead.body.code]).toEqual([422, "ACCEPTED_ON_AHEAD"]);
      for (const over of [{ acceptedBy: " " }, { how: "post" }, { acceptedOn: "2026-02-30" }, { note: "Archived with contract version 1 unsigned." }, { status: "accepted" }]) {
        expect((await accept(f, over)).status, JSON.stringify(over)).toBe(400);
      }
      expect((await standing(f)).status).toBe("sent");
    });

    it("is for the venue's own commercial team", async () => {
      const f = await sentProposal();
      const nowhere = await call("POST", `/proposals/${randomUUID()}/acceptance`, f.otherStaff, { version: 1, acceptedBy: "Ada Client", how: "phone", acceptedOn: "2026-03-02" });
      expect(await accept(f, {}, f.otherStaff)).toEqual(nowhere);
      // Never by the plain NOT_FOUND of an API that has no such route.
      expect([nowhere.status, nowhere.body.code]).toEqual([404, "PROPOSAL_NOT_FOUND"]);
      expect((await accept(f, {}, f.hallkeeper)).status).toBe(403);
      expect((await accept(f, {}, {})).status).toBe(401);
      expect((await standing(f)).status).toBe("sent");
    });
  });

  describe("on the Proposals desk", () => {
    it("each accepted one says where its agreement stands, and one rule counts those that nobody has signed", async () => {
      const f = await sentProposal();
      expect((await desk(f)).data).toMatchObject([{ status: "sent", agreement: null }]);
      expect((await desk(f)).agreementsUnsigned).toBe(0);

      await onTheLink(f);
      const waiting = await desk(f, "?agreement=unsigned");
      expect(waiting.data).toMatchObject([{ id: f.proposalId, agreement: { state: "to_sign", version: 1, toSign: true } }]);
      expect([waiting.agreementsUnsigned, waiting.meta.total]).toEqual([1, 1]);

      const { today, toRecord } = await agreementOf(f);
      const recorded = await call("POST", `/proposals/${f.proposalId}/contract/signature`, { ...f.staff, "idempotency-key": randomUUID() },
        { ...toRecord, how: "paper", signedOn: today, note: null });
      expect(recorded.status, JSON.stringify(recorded.body)).toBe(201);
      const after = await desk(f, "?agreement=unsigned");
      expect([after.data, after.agreementsUnsigned]).toEqual([[], 0]);
      expect((await desk(f)).data).toMatchObject([{ agreement: { state: "recorded", signerName: "Ada Client", signedOn: today, how: "paper", toSign: false } }]);
    });

    it("does not call one unsigned at a venue that keeps no terms and prepared none, and says so on its row", async () => {
      const f = await sentProposal(null);
      await onTheLink(f);
      const all = await desk(f);
      expect(all.data).toMatchObject([{ agreement: { state: "not_prepared", why: "no_terms", toSign: false } }]);
      expect(all.agreementsUnsigned).toBe(0);
    });

    it("counts no other venue's, and refuses another question than the one it knows", async () => {
      const f = await sentProposal();
      await onTheLink(f);
      const other = await sentProposal();
      expect((await desk(other)).agreementsUnsigned).toBe(0);
      expect((await call("GET", "/proposals/desk?agreement=signed", f.staff)).status).toBe(400);
    });
  });
});
