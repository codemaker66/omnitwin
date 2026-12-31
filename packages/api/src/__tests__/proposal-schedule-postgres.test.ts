import Fastify, { type FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  CONTRACT_CONSENT_STATEMENT, contractDocumentDigest, proposalVersionPayloadDigest,
  type ClientContractView, type ProposalVersionPayload, type Schedule, type StaffContractView,
} from "@omnitwin/types";
import { proposalContractRoutes, proposalShareContractRoutes } from "../routes/contracts.js";
import { proposalRoutes, proposalShareRoutes, publicProposalRoutes } from "../routes/proposals.js";
import { venueContractTermsRoutes } from "../routes/recorded-agreements.js";
import { PRICE, THREE_PAYMENTS } from "./helpers/agreed-payments.js";
import { addColleague, openPaymentsDatabase, paymentsTestUrl, seedAcceptedProposal, type AcceptedProposalFixture } from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// A version that says when its quote is to be paid, through the real routes on
// migrated PostgreSQL. Nothing writes one yet, so each is stored here by hand:
//
//   - its client, the team's preview and the team's own view are given it, the
//     first two with the event's day as it stands, and a proposal without one is
//     answered to the byte as before;
//   - no yes is taken from a page that did not show it, at either door, and a
//     refused one leaves nothing behind;
//   - nothing else that a client or the venue does is held back by it;
//   - the agreement copies it, is signed with it and hashes with it;
//   - a save that brings one is refused whole.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

interface Reply { readonly status: number; readonly text: string; readonly body: { readonly data?: unknown; readonly code?: string; readonly error?: string } }

const TERMS = "1. The date is held once the deposit is paid.";
const NOT_SHOWN = {
  error: "This proposal says when payments are due, and this page did not show it. Reload the page to read it, then accept.",
  code: "SCHEDULE_NOT_SHOWN",
};

describe.skipIf(paymentsTestUrl === undefined)("when a quote is to be paid, on migrated PostgreSQL", () => {
  let pool: Pool;
  let server: FastifyInstance;
  // The older share-code path retires on a date; these cases use it as it stands until then.
  const sunset = process.env["LEGACY_PROPOSAL_SHARE_CODE_SUNSET"];

  beforeAll(async () => {
    process.env["LEGACY_PROPOSAL_SHARE_CODE_SUNSET"] = "2099-01-01T00:00:00.000Z";
    const opened = await openPaymentsDatabase(`schedule_${randomUUID().replaceAll("-", "")}`);
    pool = opened.pool;
    server = Fastify();
    await server.register(proposalRoutes, { db: opened.db, prefix: "/proposals" });
    await server.register(proposalShareRoutes, { db: opened.db, prefix: "/proposal-share" });
    await server.register(publicProposalRoutes, { db: opened.db, prefix: "/public" });
    await server.register(proposalContractRoutes, { db: opened.db, prefix: "/proposals" });
    await server.register(proposalShareContractRoutes, { db: opened.db, prefix: "/proposal-share" });
    await server.register(venueContractTermsRoutes, { db: opened.db, prefix: "/venues" });
    await server.ready();
  }, 180_000);

  afterAll(async () => {
    if (sunset === undefined) delete process.env["LEGACY_PROPOSAL_SHARE_CODE_SUNSET"];
    else process.env["LEGACY_PROPOSAL_SHARE_CODE_SUNSET"] = sunset;
    await server?.close();
    await pool?.end();
  });

  async function call(method: "GET" | "POST" | "PUT", url: string, headers: Record<string, string> = {}, payload?: Record<string, unknown>): Promise<Reply> {
    const res = await server.inject({ method, url, headers, ...(payload === undefined ? {} : { payload }) });
    return { status: res.statusCode, text: res.body, body: res.body === "" ? {} : res.json() };
  }

  /** Stores a version as the next release will: whole, and under its own hash. */
  async function store(f: AcceptedProposalFixture, version: number, payload: ProposalVersionPayload): Promise<void> {
    await pool.query(
      `INSERT INTO proposal_versions (proposal_id, version, payload, source_hash) VALUES ($1, $2, $3, $4)
       ON CONFLICT (proposal_id, version) DO UPDATE SET payload = excluded.payload, source_hash = excluded.source_hash`,
      [f.proposalId, version, JSON.stringify(payload), proposalVersionPayloadDigest(payload)]);
  }
  const withPayments = (f: AcceptedProposalFixture, schedule: Schedule = THREE_PAYMENTS): ProposalVersionPayload => ({ ...f.payload, schedule });

  /** A proposal its client has, at a venue that keeps terms: with its payments, unless told otherwise. */
  async function sent(options: { readonly without?: boolean } = {}): Promise<AcceptedProposalFixture> {
    const f = await seedAcceptedProposal(pool, { status: "sent", quote: PRICE, eventDate: "2027-06-05" });
    const manager = await addColleague(pool, f.venueId, "manager", "Ada Example");
    expect((await call("PUT", `/venues/${f.venueId}/contract-terms`, manager.headers, { terms: TERMS, revision: 0 })).status).toBe(200);
    if (options.without !== true) await store(f, 1, withPayments(f));
    return f;
  }
  /** The six-letter link from before share links. */
  async function olderLink(f: AcceptedProposalFixture): Promise<string> {
    const code = Array.from({ length: 6 }, () => "abcdefghjkmnpqrstuvwxyz"[Math.floor(Math.random() * 23)] ?? "a").join("");
    await pool.query("UPDATE proposals SET share_code = $2 WHERE id = $1", [f.proposalId, code]);
    return code;
  }
  const approve = (f: AcceptedProposalFixture, over: Record<string, unknown> = {}): Promise<Reply> =>
    call("POST", `/proposal-share/${f.token}/approve`, {}, { authorName: "Ada Client", version: 1, ...over });
  const shown = { scheduleShown: true };
  const contractsOf = async (f: AcceptedProposalFixture): Promise<StaffContractView["versions"]> =>
    ((await call("GET", `/proposals/${f.proposalId}/contract`, f.staff)).body.data as StaffContractView).versions;

  /** Everything an acceptance writes, by the row. */
  async function written(f: AcceptedProposalFixture): Promise<unknown> {
    const { rows } = await pool.query(
      `SELECT p.status, p.accepted_name, p.sent_version, p.updated_at,
         (SELECT count(*)::int FROM proposal_status_history h WHERE h.proposal_id = p.id) AS moves,
         (SELECT count(*)::int FROM proposal_comments c WHERE c.proposal_id = p.id) AS comments,
         (SELECT count(*)::int FROM proposal_contract_versions c WHERE c.proposal_id = p.id) AS contracts,
         (SELECT count(*)::int FROM event_plan_changes c WHERE c.proposal_id = p.id) AS changes,
         (SELECT count(*)::int FROM event_plan_notifications n WHERE n.venue_id = p.venue_id) AS notices
       FROM proposals p WHERE p.id = $1`, [f.proposalId]);
    return rows[0];
  }

  describe("is read", () => {
    it("by its client, in the team's preview and in the team's own view of the version, as it was stored", async () => {
      const f = await sent();
      expect((await call("GET", `/proposal-share/${f.token}`)).body.data).toMatchObject({ version: 1, quote: PRICE, schedule: THREE_PAYMENTS });
      expect((await call("GET", `/proposals/${f.proposalId}/preview`, f.staff)).body.data).toMatchObject({ schedule: THREE_PAYMENTS });
      expect((await call("GET", `/proposals/${f.proposalId}/versions/latest`, f.staff)).body.data)
        .toMatchObject({ payload: { schedule: THREE_PAYMENTS }, sourceHash: proposalVersionPayloadDigest(withPayments(f)) });
    });

    it("and adds itself and the event's day, and nothing else, to what is answered for a proposal without one, which has no word of either", async () => {
      const f = await sent({ without: true });
      const paths = [[`/proposal-share/${f.token}`, {}], [`/proposals/${f.proposalId}/preview`, f.staff], [`/proposals/${f.proposalId}/versions/latest`, f.staff]] as const;
      const read = async (): Promise<string[]> => Promise.all(paths.map(async ([path, headers]) => (await call("GET", path, headers)).text));
      const before = await read();
      for (const text of before) expect(text).not.toMatch(/schedule|eventDay/u);
      await store(f, 1, withPayments(f));
      const after = await read();
      expect(after.map((text) => [text.includes('"schedule":'), text.includes('"eventDay":')])).toEqual([[true, true], [true, true], [true, false]]);
      const less = after.map((text) => JSON.stringify(JSON.parse(text, (name, value: unknown) => name === "schedule" || name === "eventDay" ? undefined : value))
        .replace(proposalVersionPayloadDigest(withPayments(f)), proposalVersionPayloadDigest(f.payload)));
      expect(less).toEqual(before);
    });

    it("beside the event's day as it stands, for payments kept without one, while what is stored keeps none", async () => {
      const undated: Schedule = { parts: THREE_PAYMENTS.parts.map((part) => ({ ...part, dueOn: null })) };
      const f = await sent();
      await store(f, 1, withPayments(f, undated));
      const read = async (): Promise<unknown> => {
        const pages = await Promise.all([call("GET", `/proposal-share/${f.token}`), call("GET", `/proposals/${f.proposalId}/preview`, f.staff)]);
        for (const { body } of pages) expect(body.data).toMatchObject({ schedule: undated });
        const desk = (await call("GET", `/proposals/${f.proposalId}`, f.staff)).body.data;
        return [...pages.map(({ body }) => (body.data as { eventDay?: unknown }).eventDay), (desk as { eventDate: unknown }).eventDate];
      };
      const day = (preferred: string | null): Promise<unknown> =>
        pool.query("UPDATE enquiries SET preferred_date = $2 WHERE id = (SELECT enquiry_id FROM proposals WHERE id = $1)", [f.proposalId, preferred]);
      expect(await read()).toEqual([null, null, null]);
      expect((await approve(f, shown)).status).toBe(200);
      await day("2027-06-05");
      expect(await read()).toEqual(["2027-06-05", "2027-06-05", "2027-06-05"]);
      const [agreement] = await contractsOf(f);
      expect(agreement?.document.schedule).toEqual(undated);
      expect(agreement === undefined ? null : contractDocumentDigest(agreement.document)).toBe(agreement?.documentHash);
      await day(null);
      expect(await read()).toEqual([null, null, null]);
    });

    it("not by the six-letter link, nor by another venue's people", async () => {
      const f = await sent();
      const older = await call("GET", `/public/proposals/${await olderLink(f)}`);
      expect(older.body.data).toMatchObject({ version: 1, quote: PRICE });
      expect(older.text).not.toMatch(/schedule|eventDay/u);
      for (const path of ["preview", "versions/latest", "contract"]) {
        const refused = await call("GET", `/proposals/${f.proposalId}/${path}`, f.otherStaff);
        expect([403, 404]).toContain(refused.status);
        expect(refused.text).not.toContain("322245");
      }
    });
  });

  describe("and a client's yes", () => {
    it("is refused from a page that did not show it, which leaves nothing behind, and taken from one that did", async () => {
      const f = await sent();
      const before = await written(f);
      // The very body of the page from before this.
      const refused = await approve(f);
      expect(refused).toMatchObject({ status: 409, body: NOT_SHOWN });
      expect((await approve(f, { version: undefined })).body).toEqual(NOT_SHOWN);
      expect(await written(f)).toEqual(before);
      expect((await approve(f, shown)).body.data).toEqual({ status: "accepted" });
      expect(await written(f)).toMatchObject({ status: "accepted", accepted_name: "Ada Client", moves: 1, contracts: 1 });
    });

    it("counts as shown only when the page says so in as many words", async () => {
      const f = await sent();
      for (const scheduleShown of [false, "true", 1, null]) expect((await approve(f, { scheduleShown })).status).toBe(400);
      expect(await written(f)).toMatchObject({ status: "sent", moves: 0 });
    });

    it("is refused on the six-letter link too, which shows none, and what else it can answer is not", async () => {
      const f = await sent();
      const code = await olderLink(f);
      const before = await written(f);
      const respond = (action: string): Promise<Reply> => call("POST", `/public/proposals/${code}/respond`, {}, { action, version: 1, note: "Could we pay in May?" });
      expect(await respond("accept")).toMatchObject({ status: 409, body: NOT_SHOWN });
      expect(await written(f)).toEqual(before);
      expect((await respond("request_changes")).status).toBe(200);
      expect(await written(f)).toMatchObject({ status: "changes_requested" });
    });

    it("hears first that another version was sent, or that this one is accepted already", async () => {
      const f = await sent();
      expect(await approve(f, { version: 2 })).toMatchObject({ status: 409, body: { code: "PROPOSAL_VERSION_CHANGED" } });
      expect((await approve(f, shown)).status).toBe(200);
      const after = await written(f);
      // Somebody else with the link, whose page is from before this: there is nothing left to refuse.
      expect(await approve(f)).toMatchObject({ status: 200, body: { data: { status: "accepted", already: true } } });
      expect(await written(f)).toEqual(after);
    });

    it("hears that it is accepted already when somebody else's lands while it waits its turn", async () => {
      const f = await sent();
      const theirs = await pool.connect();
      try {
        const pid = (await theirs.query<{ pid: number }>("SELECT pg_backend_pid() AS pid")).rows[0]?.pid;
        await theirs.query("BEGIN");
        await theirs.query("UPDATE proposals SET status = 'accepted' WHERE id = $1", [f.proposalId]);
        const late = approve(f);
        await vi.waitFor(async () => {
          const { rows } = await pool.query("SELECT pid FROM pg_stat_activity WHERE $1::int = ANY(pg_blocking_pids(pid))", [pid]);
          expect(rows).toHaveLength(1);
        }, { timeout: 10_000 });
        await theirs.query("COMMIT");
        expect(await late).toMatchObject({ status: 200, body: { data: { status: "accepted", already: true } } });
      } finally {
        await theirs.query("ROLLBACK");
        theirs.release();
      }
    });

    it("is asked of the version they were sent, not of one saved since", async () => {
      const plain = await sent({ without: true });
      await store(plain, 2, withPayments(plain));
      await pool.query("UPDATE proposals SET current_version = 2 WHERE id = $1", [plain.proposalId]);
      expect((await approve(plain)).status).toBe(200);
      expect((await contractsOf(plain))[0]?.document).not.toHaveProperty("schedule");

      const f = await sent();
      await store(f, 2, f.payload);
      await pool.query("UPDATE proposals SET current_version = 2 WHERE id = $1", [f.proposalId]);
      expect((await approve(f)).body).toEqual(NOT_SHOWN);
    });

    it("is refused for payments that this release cannot read, though its page cannot draw them", async () => {
      const f = await sent();
      await pool.query("UPDATE proposal_versions SET payload = jsonb_set(payload, '{schedule,parts,0,due}', '{\"on\": \"signature\"}') WHERE proposal_id = $1", [f.proposalId]);
      expect((await approve(f)).body).toEqual(NOT_SHOWN);
      expect(await written(f)).toMatchObject({ status: "sent" });
    });

    it("needs nothing more than before where the version agrees no payments, whatever a neighbour's does", async () => {
      await sent();
      const plain = await sent({ without: true });
      expect((await approve(plain)).body.data).toEqual({ status: "accepted" });
      const older = await sent({ without: true });
      expect((await call("POST", `/public/proposals/${await olderLink(older)}/respond`, {}, { action: "accept", version: 1 })).status).toBe(200);
    });
  });

  it("holds back no message, no request for changes, and none of the team's own ways of accepting", async () => {
    const asked = await sent();
    const comment = (kind: string): Promise<Reply> => call("POST", `/proposal-share/${asked.token}/comment`, {}, { kind, body: "Could we pay in May?", version: 1 });
    expect((await comment("comment")).status).toBe(201);
    expect((await comment("request_changes")).status).toBe(201);
    expect(await written(asked)).toMatchObject({ status: "changes_requested" });

    const moved = await sent();
    expect((await call("POST", `/proposals/${moved.proposalId}/transition`, moved.staff, { status: "accepted", version: 1 })).status).toBe(200);
    const phoned = await sent();
    const { clientRecordId } = (await call("GET", `/proposals/${phoned.proposalId}`, phoned.staff)).body.data as { readonly clientRecordId: string | null };
    expect((await call("POST", `/proposals/${phoned.proposalId}/acceptance`, phoned.staff, { version: 1, clientRecordId, acceptedBy: "Ada Client", how: "phone", acceptedOn: "2026-03-02", note: null })).status).toBe(200);
    for (const f of [moved, phoned]) expect((await contractsOf(f))[0]?.document.schedule).toEqual(THREE_PAYMENTS);
  });

  describe("and the agreement", () => {
    it("copies it, says it to both, and is signed by a hash with it in", async () => {
      const f = await sent();
      await approve(f, shown);
      const [mine] = await contractsOf(f);
      if (mine === undefined) throw new Error("no agreement was prepared");
      expect(mine.document).toMatchObject({ quote: PRICE, schedule: THREE_PAYMENTS, terms: TERMS });
      expect(mine.documentHash).toBe(contractDocumentDigest(mine.document));
      const { schedule: _schedule, ...without } = mine.document;
      expect(mine.documentHash).not.toBe(contractDocumentDigest(without));

      const theirs = ((await call("GET", `/proposal-share/${f.token}/contract`)).body.data as ClientContractView).contract;
      expect(theirs).toMatchObject({ document: mine.document, documentHash: mine.documentHash, signable: true });
      const signed = await call("POST", `/proposal-share/${f.token}/contract/sign`, {}, {
        contractVersion: 1, documentHash: mine.documentHash, signerName: "Ada Client", consent: true, consentStatement: CONTRACT_CONSENT_STATEMENT,
      });
      expect(signed.status, signed.text).toBe(201);
    });

    it("has no word of it where the version agreed none, and hashes as it always did", async () => {
      const f = await sent({ without: true });
      await approve(f);
      const [version] = await contractsOf(f);
      if (version === undefined) throw new Error("no agreement was prepared");
      expect(Object.keys(version.document).sort()).toEqual(["client", "contractVersion", "event", "preparedAt", "proposal", "quote", "schemaVersion", "terms", "venue"]);
      expect(version.documentHash).toBe(contractDocumentDigest(version.document));
    });
  });

  it("is refused in a save, whole, and only to somebody who could have saved: nothing changes", async () => {
    const f = await sent({ without: true });
    await pool.query("UPDATE proposals SET status = 'draft' WHERE id = $1", [f.proposalId]);
    const save = (body: Record<string, unknown>, headers = f.staff): Promise<Reply> => call("POST", `/proposals/${f.proposalId}/versions`, headers, body);
    const count = async (): Promise<unknown> => (await pool.query("SELECT count(*)::int AS versions FROM proposal_versions WHERE proposal_id = $1", [f.proposalId])).rows[0];
    const { facts: _facts, ...content } = f.payload;
    expect(await save({ ...content, schedule: THREE_PAYMENTS })).toMatchObject({
      status: 422, body: { error: "Payments cannot be saved with a version yet. Nothing was saved.", code: "SCHEDULE_NOT_TAKEN" },
    });
    // One that is not even whole, or is null, is no version at all.
    expect((await save({ ...content, schedule: { parts: THREE_PAYMENTS.parts.slice(0, 2) } })).status).toBe(400);
    expect((await save({ ...content, schedule: null })).status).toBe(400);
    expect((await save({ ...content, schedule: THREE_PAYMENTS }, f.otherStaff)).status).toBe(403);
    expect(await count()).toEqual({ versions: 1 });
    expect((await save(content)).status).toBe(201);
    expect(await count()).toEqual({ versions: 2 });
  });
});
