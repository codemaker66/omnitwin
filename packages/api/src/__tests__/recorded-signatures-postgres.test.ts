import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ACCEPTED_DUE_CODE,
  CONTRACT_CONSENT_STATEMENT,
  FORMER_COLLEAGUE,
  contractDocumentDigest,
  proposalVersionPayloadDigest,
  type ClientAgreementRecord,
  type ClientContractView,
  type ProposalAgreement,
  type SignatureWritten,
  type StaffContractVersion,
  type StaffContractView,
} from "@omnitwin/types";
import { proposalContractRoutes, proposalShareContractRoutes } from "../routes/contracts.js";
import { proposalRoutes } from "../routes/proposals.js";
import { proposalAgreementRoutes, proposalShareAgreementRoutes } from "../routes/recorded-agreements.js";
import { addColleague, openPaymentsDatabase, paymentsTestUrl, seedAcceptedProposal, type AcceptedProposalFixture } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// A signature given on paper, by email or by phone, and written down by the
// office (T-1115), through the real routes on migrated PostgreSQL:
//
//   - it goes on the very version and document the colleague's page showed,
//     with who signed, how, on which day, and who wrote it down;
//   - one press writes one, though its answer was lost;
//   - it can be taken back once, with a reason, stays readable, and counts for
//     nothing from then on; the client's own is never taken back;
//   - the client who signs and the office who records in the same moment end
//     with one signature, and the other is told which;
//   - the client's page is told the way and the day, and nobody's name but
//     the signer's;
//   - another venue's people are told that there is nothing here.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

interface Reply<T> {
  readonly status: number;
  readonly replay: unknown;
  readonly body: { readonly data?: T; readonly code?: string; readonly error?: string; readonly details?: unknown };
}

const TERMS = "1. The deposit is 25% of the hire fee.\n2. Cancellation within 90 days of the event forfeits the deposit.";
const NOTHING = { signatures: 0, withdrawals: 0, notes: 0 };

describe.skipIf(paymentsTestUrl === undefined)("a signature the venue writes down, on migrated PostgreSQL", () => {
  let pool: Pool;
  let server: FastifyInstance;
  // The routes' own connections carry this name, so a case can see them wait.
  const connectionName = `recorded_${randomUUID().replaceAll("-", "")}`;

  beforeAll(async () => {
    const opened = await openPaymentsDatabase(connectionName);
    pool = opened.pool;
    server = Fastify();
    await server.register(proposalRoutes, { db: opened.db, prefix: "/proposals" });
    await server.register(proposalContractRoutes, { db: opened.db, prefix: "/proposals" });
    await server.register(proposalAgreementRoutes, { db: opened.db, prefix: "/proposals" });
    await server.register(proposalShareContractRoutes, { db: opened.db, prefix: "/proposal-share" });
    await server.register(proposalShareAgreementRoutes, { db: opened.db, prefix: "/proposal-share" });
    await server.ready();
  }, 180_000);

  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  async function call<T>(method: "GET" | "POST", url: string, headers: Record<string, string> = {}, payload?: unknown): Promise<Reply<T>> {
    const res = await server.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }) });
    return { status: res.statusCode, replay: res.headers["idempotency-replay"], body: res.body === "" ? {} : res.json() };
  }

  const read = async (f: AcceptedProposalFixture, headers = f.staff): Promise<ProposalAgreement> => {
    const res = await call<ProposalAgreement>("GET", `/proposals/${f.proposalId}/agreement`, headers);
    if (res.body.data === undefined) throw new Error(`the agreement was not read: ${JSON.stringify(res)}`);
    return res.body.data;
  };
  const prepare = async (f: AcceptedProposalFixture, terms = TERMS): Promise<StaffContractVersion> => {
    const res = await call<StaffContractVersion>("POST", `/proposals/${f.proposalId}/contract`, f.staff, { terms, version: 1 });
    if (res.body.data === undefined) throw new Error(`no agreement was prepared: ${JSON.stringify(res)}`);
    return res.body.data;
  };
  /** An accepted proposal whose agreement waits to be signed. */
  async function waitingToBeSigned(): Promise<{ readonly f: AcceptedProposalFixture; readonly version: StaffContractVersion; readonly today: string }> {
    const f = await seedAcceptedProposal(pool);
    const version = await prepare(f);
    return { f, version, today: (await read(f)).today };
  }
  const onPaper = (version: StaffContractVersion, signedOn: string, over: Record<string, unknown> = {}) => ({
    contractVersion: version.version, documentHash: version.documentHash, signerName: "Ada Client", how: "paper", signedOn, note: null, ...over,
  });
  const record = (f: AcceptedProposalFixture, body: unknown, key: string = randomUUID(), headers = f.staff) =>
    call<SignatureWritten>("POST", `/proposals/${f.proposalId}/contract/signature`, { ...headers, "idempotency-key": key }, body);
  const takeBack = (f: AcceptedProposalFixture, signatureId: string, body: unknown = { reason: "wrong_day" }, key: string = randomUUID(), headers = f.staff) =>
    call<SignatureWritten>("POST", `/proposals/${f.proposalId}/contract/signature/${signatureId}/withdrawal`, { ...headers, "idempotency-key": key }, body);
  const sign = (f: AcceptedProposalFixture, version: StaffContractVersion, name = "Ada Client") =>
    call<{ signerName: string; already: boolean }>("POST", `/proposal-share/${f.token}/contract/sign`, {}, {
      contractVersion: version.version, documentHash: version.documentHash, signerName: name, consent: true, consentStatement: CONTRACT_CONSENT_STATEMENT,
    });
  const clientReads = async (f: AcceptedProposalFixture) => (await call<ClientContractView>("GET", `/proposal-share/${f.token}/contract`)).body.data?.contract;
  const clientRecord = (f: AcceptedProposalFixture) => call<ClientAgreementRecord>("GET", `/proposal-share/${f.token}/contract/record`);
  const archive = (f: AcceptedProposalFixture) => call("POST", `/proposals/${f.proposalId}/transition`, f.staff, { status: "archived" });

  /** The id of the signature an answer wrote. */
  function writtenId(res: Reply<SignatureWritten>): string {
    if (res.body.data === undefined) throw new Error(`nothing was written: ${JSON.stringify(res)}`);
    return res.body.data.signature.id;
  }
  async function kept(f: AcceptedProposalFixture): Promise<typeof NOTHING> {
    const { rows } = await pool.query<typeof NOTHING>(
      `SELECT (SELECT count(*)::int FROM proposal_contract_signatures s JOIN proposal_contract_versions v ON v.id = s.contract_version_id WHERE v.proposal_id = $1) AS signatures,
              (SELECT count(*)::int FROM proposal_contract_signature_withdrawals w JOIN proposal_contract_versions v ON v.id = w.contract_version_id WHERE v.proposal_id = $1) AS withdrawals,
              (SELECT count(*)::int FROM proposal_contract_signature_notes n JOIN proposal_contract_versions v ON v.id = n.contract_version_id WHERE v.proposal_id = $1) AS notes`, [f.proposalId]);
    if (rows[0] === undefined) throw new Error("nothing was counted");
    return rows[0];
  }

  /** Presses, one behind the other, while the proposal is held; then lets it go and gives their answers in that order. */
  async function oneBehindTheOther(f: AcceptedProposalFixture, ...presses: readonly (() => Promise<Reply<unknown>>)[]): Promise<readonly Reply<unknown>[]> {
    const waiting = async (): Promise<number> => (await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'", [connectionName])).rows[0]?.n ?? 0;
    const holder = await pool.connect();
    const pressed: Promise<Reply<unknown>>[] = [];
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT id FROM proposals WHERE id = $1 FOR UPDATE", [f.proposalId]);
      for (const press of presses) {
        pressed.push(press());
        await expect.poll(waiting, { timeout: 10_000 }).toBe(pressed.length);
      }
      await holder.query("COMMIT");
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
      await Promise.allSettled(pressed);
    }
    return Promise.all(pressed);
  }

  describe("written down", () => {
    it("goes on the version and document the page showed, with who signed, how, on which day and who wrote it down", async () => {
      const { f, version, today } = await waitingToBeSigned();
      const before = await read(f);
      expect(before.agreement).toMatchObject({ state: "to_sign", version: 1, onLink: true, toSign: true });
      expect(before.toRecord).toEqual({ contractVersion: 1, documentHash: version.documentHash, signerName: "Ada Client" });

      const res = await record(f, onPaper(version, today, { signerName: "  Ada Client ", note: "Signed copy in the blue folder" }));
      expect([res.status, res.replay], JSON.stringify(res.body)).toEqual([201, "false"]);
      expect(res.body.data?.signature).toMatchObject({
        contractVersion: 1, signerName: "Ada Client", how: "paper", signedOn: today, note: "Signed copy in the blue folder", noteRemoved: false,
        recordedBy: "Fixture staff", takenBack: null,
      });
      expect(res.body.data?.view.agreement).toMatchObject({ state: "recorded", signerName: "Ada Client", signedOn: today, how: "paper", toSign: false });
      expect(res.body.data?.view.toRecord).toBeNull();

      const { rows } = await pool.query("SELECT * FROM proposal_contract_signatures WHERE contract_version_id = $1", [version.id]);
      expect(rows).toHaveLength(1);
      // What nobody gave is not there: no address, no words agreed to, no browser and no link.
      expect(rows[0]).toMatchObject({
        given: "recorded", document_hash: version.documentHash, signer_email: null, consent_statement: null, user_agent: null, share_token_id: null, share_token_prefix: null,
      });
    });

    it("needs no email of the client's: an agreement with none is recorded, though it cannot be signed on the link", async () => {
      const f = await seedAcceptedProposal(pool);
      await pool.query("UPDATE proposals SET enquiry_id = NULL WHERE id = $1", [f.proposalId]);
      const version = await prepare(f);
      const { today, agreement, toRecord } = await read(f);
      expect(agreement).toMatchObject({ state: "to_sign", onLink: false, toSign: true });
      expect(toRecord?.signerName).toBe("Ada Client");
      expect((await record(f, onPaper(version, today, { how: "phone" }))).status).toBe(201);
    });

    it("leaves the name for the colleague to write where the venue knows the client by an address alone", async () => {
      const f = await seedAcceptedProposal(pool);
      await pool.query("UPDATE enquiries SET name = '' WHERE id = (SELECT enquiry_id FROM proposals WHERE id = $1)", [f.proposalId]);
      await prepare(f);
      expect((await read(f)).toRecord?.signerName).toBeNull();
    });

    it("leaves it to them too on an agreement made out to a number, and takes no number for it", async () => {
      const { f, version, today } = await waitingToBeSigned();
      const numbered = { ...version.document, contractVersion: 2, client: { name: "07700 900123", email: null } };
      await pool.query(
        `INSERT INTO proposal_contract_versions (venue_id, proposal_id, version, proposal_version, proposal_version_hash, document, document_hash)
         SELECT venue_id, proposal_id, 2, proposal_version, proposal_version_hash, $2, $3 FROM proposal_contract_versions WHERE id = $1`,
        [version.id, JSON.stringify(numbered), contractDocumentDigest(numbered)]);
      const { toRecord } = await read(f);
      expect(toRecord).toEqual({ contractVersion: 2, documentHash: contractDocumentDigest(numbered), signerName: null });
      const res = await record(f, { ...toRecord, signerName: "07700 900123", how: "phone", signedOn: today, note: null });
      expect(res).toMatchObject({ status: 400, body: { code: "VALIDATION_ERROR", details: [{ path: ["signerName"], message: "Write the name of whoever signed." }] } });
      expect(await kept(f)).toEqual(NOTHING);
    });

    it("takes a day long gone, and none that is still to come on the venue's own calendar", async () => {
      const { f, version, today } = await waitingToBeSigned();
      const tomorrow = new Date(Date.parse(`${today}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
      const ahead = await record(f, onPaper(version, tomorrow));
      expect([ahead.status, ahead.body.code]).toEqual([422, "SIGNED_ON_AHEAD"]);
      expect(await kept(f)).toEqual(NOTHING);
      expect((await record(f, onPaper(version, "2026-03-01"))).body.data?.signature.signedOn).toBe("2026-03-01");
    });

    it("refuses what cannot be a signature, and writes nothing", async () => {
      const { f, version, today } = await waitingToBeSigned();
      const wrong: readonly Record<string, unknown>[] = [
        { signerName: "   " }, { signerName: "Ada\u0000Client" }, { how: "fax" }, { signedOn: "2026-02-30" }, { note: "x".repeat(501) },
        { documentHash: "0" }, { consentStatement: CONTRACT_CONSENT_STATEMENT },
      ];
      for (const over of wrong) expect((await record(f, onPaper(version, today, over))).status, JSON.stringify(over)).toBe(400);
      expect(await kept(f)).toEqual(NOTHING);
    });

    it("goes on nothing but the agreement the page showed: not one prepared since, and not another document", async () => {
      const { f, version, today } = await waitingToBeSigned();
      expect((await record(f, onPaper(version, today, { documentHash: "0".repeat(64) }))).body.code).toBe("CONTRACT_VERSION_CHANGED");
      const newer = await prepare(f, `${TERMS}\n3. Music ends at midnight.`);
      const res = await record(f, onPaper(version, today));
      expect([res.status, res.body.code]).toEqual([409, "CONTRACT_VERSION_CHANGED"]);
      expect(res.body.error).toContain("Version 2 of the agreement is on record now");
      expect(await kept(f)).toEqual(NOTHING);
      expect((await record(f, onPaper(newer, today))).status).toBe(201);
    });

    it("goes on no agreement to an earlier offer, though no newer one is prepared: the client has accepted another price since", async () => {
      const { f, version, today } = await waitingToBeSigned();
      const quote = f.payload.quote;
      if (quote === null) throw new Error("the first offer has a price");
      const dearer = { ...f.payload, quote: { ...quote, lineItems: [{ description: "Grand Hall hire", quantity: 1, unitAmountMinor: 310_000, lineTotalMinor: 310_000 }], subtotalMinor: 310_000, totalMinor: 310_000 } };
      // An administrator's override puts it back with the client on a newer version, which they accept.
      await pool.query("INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, 2, $2, $3)", [f.proposalId, JSON.stringify(dearer), proposalVersionPayloadDigest(dearer)]);
      await pool.query("UPDATE proposals SET status = 'sent', current_version = 2, sent_version = 2, accepted_name = NULL WHERE id = $1", [f.proposalId]);
      expect((await call("POST", `/proposals/${f.proposalId}/transition`, f.staff, { status: "accepted", version: 2 })).status).toBe(200);
      const now = await read(f);
      expect(now.agreement).toMatchObject({ state: "not_prepared", why: "older_version" });
      expect(now.toRecord).toBeNull();

      const res = await record(f, onPaper(version, today));
      expect([res.status, res.body.code]).toEqual([409, "CONTRACT_VERSION_CHANGED"]);
      expect(await kept(f)).toEqual(NOTHING);
    });

    it("waits for the client's yes and for an agreement, and is still possible once the accepted proposal is archived", async () => {
      const sent = await seedAcceptedProposal(pool, { status: "sent" });
      const about = { contractVersion: 1, documentHash: "a".repeat(64), signerName: "Ada Client", how: "paper", signedOn: "2026-03-01", note: null };
      expect((await record(sent, about)).body.code).toBe("NOT_ACCEPTED");
      expect((await read(sent)).agreement).toBeNull();
      const without = await seedAcceptedProposal(pool);
      expect((await record(without, about)).body.code).toBe("NO_AGREEMENT");

      const { f, version, today } = await waitingToBeSigned();
      expect((await call("POST", `/proposals/${f.proposalId}/transition`, f.staff, { status: "archived", unsignedContractVersionId: version.id })).status).toBe(200);
      expect((await record(f, onPaper(version, today))).status).toBe(201);
    });

    it("keeps the first: a second is told how it is on record already, on the link or by hand", async () => {
      const { f, version, today } = await waitingToBeSigned();
      await record(f, onPaper(version, today));
      const second = await record(f, onPaper(version, today, { how: "email", signerName: "Somebody Else" }));
      expect([second.status, second.body.code]).toEqual([409, "SIGNATURE_ON_RECORD"]);
      expect(second.body.error).toMatch(/^This is on record already as signed on paper on .+ by Ada Client\. Nothing more was recorded\.$/u);

      const other = await waitingToBeSigned();
      await sign(other.f, other.version);
      const after = await record(other.f, onPaper(other.version, today));
      expect([after.status, after.body.code]).toEqual([409, "SIGNATURE_ON_RECORD"]);
      expect(after.body.error).toMatch(/^Ada Client signed this on the client's link on /u);
      expect(await kept(other.f)).toEqual({ ...NOTHING, signatures: 1 });
    });
  });

  describe("one press writes one", () => {
    it("needs a key for the press", async () => {
      const { f, version, today } = await waitingToBeSigned();
      expect((await call("POST", `/proposals/${f.proposalId}/contract/signature`, f.staff, onPaper(version, today))).status).toBe(400);
      expect((await record(f, onPaper(version, today), "again")).status).toBe(400);
      expect(await kept(f)).toEqual(NOTHING);
    });

    it("answers the same press again with the signature it wrote, however things have moved on", async () => {
      const { f, version, today } = await waitingToBeSigned();
      const key = randomUUID();
      const body = onPaper(version, today, { note: "By post" });
      const first = await record(f, body, key);
      await prepare(f, `${TERMS}\n3. Music ends at midnight.`);
      const again = await record(f, body, key.toUpperCase());
      expect([again.status, again.replay]).toEqual([200, "true"]);
      expect(writtenId(again)).toBe(writtenId(first));
      expect(await kept(f)).toEqual({ signatures: 1, withdrawals: 0, notes: 1 });
    });

    it("refuses the key for anything else: another name, day, way or note, another colleague, another proposal", async () => {
      const { f, version, today } = await waitingToBeSigned();
      const key = randomUUID();
      await record(f, onPaper(version, today), key);
      for (const over of [{ signerName: "Someone Else" }, { signedOn: "2026-03-01" }, { how: "email" }, { note: "By post" }]) {
        expect((await record(f, onPaper(version, today, over), key)).body.code, JSON.stringify(over)).toBe("IDEMPOTENCY_KEY_REUSED");
      }
      const colleague = await addColleague(pool, f.venueId, "sales", "Ada Example");
      expect((await record(f, onPaper(version, today), key, colleague.headers)).body.code).toBe("IDEMPOTENCY_KEY_REUSED");
      expect(await kept(f)).toEqual({ ...NOTHING, signatures: 1 });
    });

    it("writes one row when the press arrives twice at once", async () => {
      const { f, version, today } = await waitingToBeSigned();
      const key = randomUUID();
      const press = () => record(f, onPaper(version, today), key);
      const answers = await oneBehindTheOther(f, press, press);
      expect(answers.map(({ status }) => status)).toEqual([201, 200]);
      expect(await kept(f)).toEqual({ ...NOTHING, signatures: 1 });
    });
  });

  describe("taken back", () => {
    it("stays readable with who took it back and why, and counts for nothing: another is recorded, or the client signs", async () => {
      const { f, version, today } = await waitingToBeSigned();
      const wrong = writtenId(await record(f, onPaper(version, today, { signerName: "Ada Clint", note: "By post" })));
      const back = await takeBack(f, wrong, { reason: "wrong_name", note: "It is Client, not Clint" });
      expect(back.status, JSON.stringify(back.body)).toBe(201);
      expect(back.body.data?.signature).toMatchObject({
        signerName: "Ada Clint", note: "By post", takenBack: { reason: "wrong_name", note: "It is Client, not Clint", noteRemoved: false, by: "Fixture staff" },
      });
      expect(back.body.data?.view.agreement).toMatchObject({ state: "to_sign", signerName: null, toSign: true });
      expect(back.body.data?.view.toRecord?.contractVersion).toBe(1);
      expect(await clientReads(f)).toMatchObject({ signature: null, signable: true });

      const right = writtenId(await record(f, onPaper(version, today)));
      await takeBack(f, right, { reason: "not_signed" });
      expect((await sign(f, version)).status).toBe(201);
      const now = await read(f);
      expect(now.agreement).toMatchObject({ state: "signed", signerName: "Ada Client", how: null });
      expect(now.recorded.map(({ id, takenBack }) => [id, takenBack?.reason])).toEqual([[right, "not_signed"], [wrong, "wrong_name"]]);
      expect(await kept(f)).toEqual({ signatures: 3, withdrawals: 2, notes: 1 });
    });

    it("happens once: the same press again is answered alike, another is told", async () => {
      const { f, version, today } = await waitingToBeSigned();
      const id = writtenId(await record(f, onPaper(version, today)));
      const key = randomUUID();
      expect((await takeBack(f, id, { reason: "wrong_day" }, key)).status).toBe(201);
      const again = await takeBack(f, id, { reason: "wrong_day" }, key);
      expect([again.status, again.replay]).toEqual([200, "true"]);
      expect((await takeBack(f, id, { reason: "wrong_name" }, key)).body.code).toBe("IDEMPOTENCY_KEY_REUSED");
      expect((await takeBack(f, id)).body.code).toBe("SIGNATURE_ALREADY_TAKEN_BACK");
      expect(await kept(f)).toEqual({ ...NOTHING, signatures: 1, withdrawals: 1 });
    });

    it("needs a reason, and words where the reason is another", async () => {
      const { f, version, today } = await waitingToBeSigned();
      const id = writtenId(await record(f, onPaper(version, today)));
      expect((await takeBack(f, id, {})).status).toBe(400);
      expect((await takeBack(f, id, { reason: "other" })).status).toBe(400);
      expect((await takeBack(f, id, { reason: "other", note: "Signed for the wrong year" })).status).toBe(201);
    });

    it("is never of the client's own signature, nor of a signature on another proposal", async () => {
      const { f, version, today } = await waitingToBeSigned();
      await sign(f, version);
      const { rows } = await pool.query<{ id: string }>("SELECT id FROM proposal_contract_signatures WHERE contract_version_id = $1", [version.id]);
      const theirs = await takeBack(f, rows[0]?.id ?? "");
      expect([theirs.status, theirs.body.code]).toEqual([409, "SIGNED_BY_CLIENT"]);
      expect(await clientReads(f)).toMatchObject({ signature: { signerName: "Ada Client" } });

      const other = await waitingToBeSigned();
      const id = writtenId(await record(other.f, onPaper(other.version, today)));
      const elsewhere = await takeBack(f, id);
      expect([elsewhere.status, elsewhere.body.code]).toEqual([404, "SIGNATURE_NOT_FOUND"]);
      expect(await kept(other.f)).toEqual({ ...NOTHING, signatures: 1 });
    });
  });

  describe("at the same moment as somebody else", () => {
    it("the client signs first: theirs stands, and the office is told so", async () => {
      const { f, version, today } = await waitingToBeSigned();
      const [client, office] = await oneBehindTheOther(f, () => sign(f, version), () => record(f, onPaper(version, today)));
      expect([client?.status, office?.status], JSON.stringify([client?.body, office?.body])).toEqual([201, 409]);
      expect(office?.body.error).toMatch(/^Ada Client signed this on the client's link on /u);
      expect((await read(f)).agreement).toMatchObject({ state: "signed" });
      expect(await kept(f)).toEqual({ ...NOTHING, signatures: 1 });
    });

    it("the office records first: that stands, the client's Sign is refused, and their page says how it is on record", async () => {
      const { f, version, today } = await waitingToBeSigned();
      const [office, client] = await oneBehindTheOther(f, () => record(f, onPaper(version, today)), () => sign(f, version));
      expect([office?.status, client?.status], JSON.stringify([office?.body, client?.body])).toEqual([201, 409]);
      expect(client?.body.code).toBe("CONTRACT_NOT_SIGNABLE");
      expect((await clientRecord(f)).body.data?.recorded).toEqual({ contractVersion: 1, signerName: "Ada Client", how: "paper", signedOn: today });
      expect(await kept(f)).toEqual({ ...NOTHING, signatures: 1 });
    });

    it("two colleagues record it: one is kept, and the other is told", async () => {
      const { f, version, today } = await waitingToBeSigned();
      const answers = await oneBehindTheOther(f, () => record(f, onPaper(version, today)), () => record(f, onPaper(version, today, { how: "email" })));
      expect(answers.map(({ status }) => status)).toEqual([201, 409]);
      expect(await kept(f)).toEqual({ ...NOTHING, signatures: 1 });
    });

    it("a new version is prepared first: nothing is recorded on the one before it", async () => {
      const { f, version, today } = await waitingToBeSigned();
      const [made, office] = await oneBehindTheOther(f,
        () => call("POST", `/proposals/${f.proposalId}/contract`, f.staff, { terms: "1. Other terms.", version: 1 }), () => record(f, onPaper(version, today)));
      expect([made?.status, office?.body.code]).toEqual([201, "CONTRACT_VERSION_CHANGED"]);
      expect(await kept(f)).toEqual(NOTHING);
    });
  });

  describe("everybody who asks whether it is signed", () => {
    it("the archive: refused while nobody has signed, open once it is recorded, and refused again once that is taken back", async () => {
      const { f, version, today } = await waitingToBeSigned();
      expect((await archive(f)).body.code).toBe(ACCEPTED_DUE_CODE);
      const id = writtenId(await record(f, onPaper(version, today)));
      await takeBack(f, id);
      expect((await archive(f)).body.code).toBe(ACCEPTED_DUE_CODE);
      await record(f, onPaper(version, today));
      expect((await archive(f)).status).toBe(200);
    });

    it("the client's page: read as before, with no Sign, and the way and the day beside it, but never who wrote it down nor the note", async () => {
      const { f, version, today } = await waitingToBeSigned();
      expect((await clientRecord(f)).body.data).toEqual({ recorded: null });
      const id = writtenId(await record(f, onPaper(version, today, { how: "email", note: "Her sister sent it on" })));
      expect(await clientReads(f)).toMatchObject({ version: 1, signature: null, signable: false });
      const told = await server.inject({ method: "GET", url: `/proposal-share/${f.token}/contract/record` });
      expect(told.json()).toEqual({ data: { recorded: { contractVersion: 1, signerName: "Ada Client", how: "email", signedOn: today } } });
      expect(told.headers["cache-control"]).toBe("private, no-store");
      await takeBack(f, id);
      expect((await clientRecord(f)).body.data).toEqual({ recorded: null });
      expect((await clientReads(f))?.signable).toBe(true);
    });

    it("the team's list of versions, which pages open since before read strictly: nothing new in it, and no signature it cannot show", async () => {
      const { f, version, today } = await waitingToBeSigned();
      await record(f, onPaper(version, today));
      const view = (await call<StaffContractView>("GET", `/proposals/${f.proposalId}/contract`, f.staff)).body.data;
      expect(Object.keys(view ?? {}).sort()).toEqual(["acceptedVersion", "clientEmail", "versions"]);
      expect(view?.versions[0]).toEqual({ ...version, signature: null });
    });

    it("the same terms prepared again: the agreement that is on record already, signature and all", async () => {
      const { f, version, today } = await waitingToBeSigned();
      await record(f, onPaper(version, today));
      expect((await prepare(f)).id).toBe(version.id);
      expect((await read(f)).agreement?.state).toBe("recorded");
    });
  });

  it("is for the venue's own commercial team; another venue's people are told that there is nothing here", async () => {
    const { f, version, today } = await waitingToBeSigned();
    const id = writtenId(await record(f, onPaper(version, today)));
    const nowhere = `/proposals/${randomUUID()}/agreement`;
    const none = await call("GET", nowhere, f.otherStaff);
    const answers = [
      await call("GET", `/proposals/${f.proposalId}/agreement`, f.otherStaff),
      await record(f, onPaper(version, today), randomUUID(), f.otherStaff),
      await takeBack(f, id, { reason: "wrong_day" }, randomUUID(), f.otherStaff),
    ];
    for (const answer of answers) expect([answer.status, answer.body]).toEqual([none.status, none.body]);
    // Never by the plain NOT_FOUND of an API that has no such route.
    expect([none.status, none.body.code]).toEqual([404, "PROPOSAL_NOT_FOUND"]);
    expect((await call("GET", `/proposals/${f.proposalId}/agreement`, f.hallkeeper)).status).toBe(403);
    expect((await record(f, onPaper(version, today), randomUUID(), f.hallkeeper)).status).toBe(403);
    expect((await takeBack(f, id, { reason: "wrong_day" }, randomUUID(), f.hallkeeper)).status).toBe(403);
    expect((await call("GET", `/proposals/${f.proposalId}/agreement`)).status).toBe(401);
    expect(await kept(f)).toEqual({ ...NOTHING, signatures: 1 });
  });

  it("calls the colleague who wrote it down, or took it back, a former one when their account was emptied", async () => {
    const { f, version, today } = await waitingToBeSigned();
    const colleague = await addColleague(pool, f.venueId, "sales", "Ada Example");
    const id = writtenId(await record(f, onPaper(version, today), randomUUID(), colleague.headers));
    await takeBack(f, id, { reason: "wrong_day" }, randomUUID(), colleague.headers);
    expect((await read(f)).recorded).toMatchObject([{ recordedBy: "Ada Example", takenBack: { by: "Ada Example" } }]);
    await pool.query("UPDATE users SET name = 'Erased', display_name = NULL WHERE id = $1", [colleague.id]);
    expect((await read(f)).recorded).toMatchObject([{ recordedBy: FORMER_COLLEAGUE, takenBack: { by: FORMER_COLLEAGUE } }]);
  });

  it("keeps a name for the record when the colleague's account has gone", async () => {
    const { f, version, today } = await waitingToBeSigned();
    const colleague = await addColleague(pool, f.venueId, "sales", "Ada Example");
    await record(f, onPaper(version, today), randomUUID(), colleague.headers);
    await pool.query("DELETE FROM users WHERE id = $1", [colleague.id]);
    expect((await read(f)).recorded[0]?.recordedBy).toBe(FORMER_COLLEAGUE);
  });
});
