import Fastify, { type FastifyInstance } from "fastify";
import rawBody from "fastify-raw-body";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ACCEPTED_DUE_CODE,
  archivedUnsignedNote,
  CONTRACT_CONSENT_STATEMENT,
  type AcceptedDue,
  type ClientContractView,
  type ClientDepositView,
  type DepositRequestView,
  type StaffContractVersion,
  type StaffContractView,
  type StaffDepositView,
} from "@omnitwin/types";
import { proposalRoutes } from "../routes/proposals.js";
import { proposalDepositRoutes, proposalShareDepositRoutes } from "../routes/deposits.js";
import { proposalContractRoutes, proposalShareContractRoutes } from "../routes/contracts.js";
import { stripeWebhookRoutes } from "../routes/stripe-webhook.js";
import {
  TestDepositGateway,
  openPaymentsDatabase,
  paymentsTestUrl,
  seedAcceptedProposal,
  stripeEvent,
  stripeSignature,
  type AcceptedProposalFixture,
} from "./helpers/payments-db.js";

// ---------------------------------------------------------------------------
// An accepted proposal is not archived, nor moved anywhere else, while a
// deposit asked for is unpaid or a contract prepared is unsigned: the client
// would be left with a payment and a signature their link refuses. Through
// the real routes on migrated PostgreSQL, Stripe answered at the gateway:
//
//   - the move is refused with what is due, and nothing changes;
//   - once nothing is due it goes through, and the deposit and the contract
//     stay readable to the venue and to the client;
//   - a deposit asked for, a contract prepared, a payment landing, a
//     signature given or a request withdrawn at the moment of the archive,
//     in either order, never ends with an archived proposal that has
//     something due, and never refuses for ever;
//   - the admin's override and the platform admin's delete wait the same;
//   - a signature alone has one way past: the archive asked for again naming
//     the version left unsigned, recorded on the proposal's history with the
//     version, who and when in the same transaction. Money due has none. A
//     client's signature and that archive at the same moment never both
//     stand, and no move is made twice.
// ---------------------------------------------------------------------------

process.env["NODE_ENV"] = "test";

interface Reply<T> { readonly status: number; readonly body: { readonly data?: T; readonly code?: string; readonly details?: unknown } }

const TERMS = "1. A deposit of 20% of the hire fee secures the date.\n2. Cancellation within 90 days forfeits the deposit.";

describe.skipIf(paymentsTestUrl === undefined)("an accepted proposal leaves accepted only with nothing due on it", () => {
  let pool: Pool;
  let server: FastifyInstance;
  // The routes' own connections carry this name, so a test can see them wait.
  const connectionName = `archive_due_${randomUUID().replaceAll("-", "")}`;
  const gateway = new TestDepositGateway();
  const payments = { status: "ready" as const, gateway, venueSlug: "unset", frontendUrl: "https://venviewer.test" };

  beforeAll(async () => {
    const opened = await openPaymentsDatabase(connectionName);
    pool = opened.pool;
    server = Fastify();
    await server.register(rawBody, { field: "rawBody", global: false, runFirst: true, encoding: false });
    await server.register(proposalRoutes, { db: opened.db, prefix: "/proposals" });
    await server.register(proposalDepositRoutes, { db: opened.db, payments, prefix: "/proposals" });
    await server.register(proposalContractRoutes, { db: opened.db, prefix: "/proposals" });
    await server.register(proposalShareDepositRoutes, { db: opened.db, payments, prefix: "/proposal-share" });
    await server.register(proposalShareContractRoutes, { db: opened.db, prefix: "/proposal-share" });
    await server.register(stripeWebhookRoutes, { db: opened.db, payments, prefix: "/webhooks" });
    await server.ready();
  }, 180_000);

  afterAll(async () => {
    await server?.close();
    await pool?.end();
  });

  async function call<T>(method: "GET" | "POST" | "DELETE", url: string, headers: Record<string, string> = {}, payload?: unknown): Promise<Reply<T>> {
    const res = await server.inject({ method, url, headers, ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }) });
    return { status: res.statusCode, body: res.body === "" ? {} : res.json() };
  }

  /** An accepted proposal at the venue the Stripe key belongs to. */
  async function accepted(): Promise<AcceptedProposalFixture> {
    const slug = `th-${randomUUID().slice(0, 12)}`;
    payments.venueSlug = slug;
    return seedAcceptedProposal(pool, { venueSlug: slug });
  }

  const move = (f: AcceptedProposalFixture, status: string, headers = f.staff) =>
    call<Record<string, unknown>>("POST", `/proposals/${f.proposalId}/transition`, headers, { status });
  const archive = (f: AcceptedProposalFixture) => move(f, "archived");
  /** The second step: the archive asked for again, naming the contract version the refusal said is unsigned. */
  const anyway = (f: AcceptedProposalFixture, versionId: string, headers = f.staff, extra: Record<string, unknown> = {}) =>
    call<Record<string, unknown>>("POST", `/proposals/${f.proposalId}/transition`, headers, { status: "archived", unsignedContractVersionId: versionId, ...extra });
  const ask = (f: AcceptedProposalFixture) =>
    call<DepositRequestView>("POST", `/proposals/${f.proposalId}/deposit`, f.staff, { basis: "amount", amountMinor: 50_000, version: 1 });
  const withdraw = (f: AcceptedProposalFixture, requestId: string) =>
    call<DepositRequestView>("POST", `/proposals/${f.proposalId}/deposit/${requestId}/cancel`, f.staff);
  const prepare = (f: AcceptedProposalFixture, terms = TERMS) =>
    call<StaffContractVersion>("POST", `/proposals/${f.proposalId}/contract`, f.staff, { terms, version: 1 });
  const sign = (f: AcceptedProposalFixture, version: StaffContractVersion) =>
    call<{ signerName: string }>("POST", `/proposal-share/${f.token}/contract/sign`, {}, {
      contractVersion: version.version, documentHash: version.documentHash, signerName: "Ada Client", consent: true, consentStatement: CONTRACT_CONSENT_STATEMENT,
    });
  const staffDeposit = (f: AcceptedProposalFixture) => call<StaffDepositView>("GET", `/proposals/${f.proposalId}/deposit`, f.staff);
  const clientDeposit = (f: AcceptedProposalFixture) => call<ClientDepositView>("GET", `/proposal-share/${f.token}/deposit`);
  const staffContract = (f: AcceptedProposalFixture) => call<StaffContractView>("GET", `/proposals/${f.proposalId}/contract`, f.staff);
  const clientContract = (f: AcceptedProposalFixture) => call<ClientContractView>("GET", `/proposal-share/${f.token}/contract`);

  async function askedFor(f: AcceptedProposalFixture): Promise<string> {
    const asked = await ask(f);
    expect(asked.status, JSON.stringify(asked.body)).toBe(201);
    return asked.body.data?.id ?? "";
  }

  async function prepared(f: AcceptedProposalFixture, terms = TERMS): Promise<StaffContractVersion> {
    const made = await prepare(f, terms);
    expect(made.status, JSON.stringify(made.body)).toBe(201);
    return made.body.data as StaffContractVersion;
  }

  /** Where the proposal stands, and the moves recorded for it. */
  async function stored(f: AcceptedProposalFixture): Promise<{ readonly status: string; readonly deleted: boolean; readonly moves: readonly string[] }> {
    const [row] = (await pool.query<{ status: string; deleted: boolean }>("SELECT status, deleted_at IS NOT NULL AS deleted FROM proposals WHERE id = $1", [f.proposalId])).rows;
    const moves = (await pool.query<{ to_status: string }>("SELECT to_status FROM proposal_status_history WHERE proposal_id = $1 ORDER BY created_at", [f.proposalId])).rows;
    return { status: row?.status ?? "", deleted: row?.deleted ?? false, moves: moves.map((move) => move.to_status) };
  }

  interface Move {
    readonly fromStatus: string; readonly toStatus: string; readonly changedBy: string | null; readonly changedByName: string | null;
    readonly note: string | null; readonly createdAt: string;
  }

  /** The proposal's history, as the desk reads it. */
  async function history(f: AcceptedProposalFixture): Promise<readonly Move[]> {
    const res = await call<Move[]>("GET", `/proposals/${f.proposalId}/history`, f.staff);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    return res.body.data ?? [];
  }

  /** The signed-in person a request's headers stand for. */
  const who = (headers: Record<string, string>): string =>
    (JSON.parse((headers["authorization"] ?? "").slice("Bearer ".length)) as { readonly id: string }).id;

  /** An accepted proposal refused only for its contract's signature, with the version the refusal named. */
  async function refusedForTheSignature(): Promise<{ readonly f: AcceptedProposalFixture; readonly version: StaffContractVersion }> {
    const f = await accepted();
    const version = await prepared(f);
    refused(await archive(f), { deposit: null, contract: "unsigned" }, version);
    return { f, version };
  }

  /** Refused with what is due; an unsigned contract also names its version, by id and number (`unsigned`, when the case knows it). */
  function refused(res: Reply<unknown> | undefined, due: AcceptedDue, unsigned?: StaffContractVersion): void {
    expect(res?.status, JSON.stringify(res?.body)).toBe(409);
    expect(res?.body.code).toBe(ACCEPTED_DUE_CODE);
    expect(res?.body.details).toEqual({
      ...due,
      contractVersionId: due.contract === null ? null : unsigned?.id ?? expect.stringMatching(/^[0-9a-f-]{36}$/u) as string,
      contractVersion: due.contract === null ? null : unsigned?.version ?? expect.any(Number) as number,
    });
  }

  /** How many "Contract signed" notices the venue's team has had. */
  async function signedNotices(f: AcceptedProposalFixture): Promise<number> {
    const { rows } = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM event_plan_notifications WHERE venue_id = $1 AND title = 'Contract signed'", [f.venueId]);
    return rows[0]?.n ?? 0;
  }

  /** Whether the proposal holds a signature on that version. */
  async function signatureKept(version: StaffContractVersion): Promise<boolean> {
    const { rows } = await pool.query("SELECT 1 FROM proposal_contract_signatures WHERE contract_version_id = $1", [version.id]);
    return rows.length > 0;
  }

  async function archived(f: AcceptedProposalFixture): Promise<void> {
    const res = await archive(f);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    // Archived from accepted, the client's link still opens, read only.
    expect(res.body.data).toMatchObject({ status: "archived", linkOpen: true });
  }

  async function stripeReports(type: string, object: Record<string, unknown>): Promise<string | undefined> {
    const body = stripeEvent(type, object);
    const res = await server.inject({ method: "POST", url: "/webhooks/stripe", payload: body, headers: { "content-type": "application/json", "stripe-signature": stripeSignature(body) } });
    return res.json<{ outcome?: string }>().outcome;
  }

  interface Page { readonly session: string; readonly metadata: unknown; readonly intent: string }

  /** The client presses Pay: a checkout page opened at Stripe. */
  async function opened(f: AcceptedProposalFixture, requestId: string): Promise<Page> {
    const pressed = await call<{ url: string }>("POST", `/proposal-share/${f.token}/deposit/checkout`, {}, { requestId });
    expect(pressed.status, JSON.stringify(pressed.body)).toBe(200);
    const { rows } = await pool.query<{ session: string }>(
      "SELECT stripe_checkout_session_id AS session FROM deposit_payments WHERE deposit_request_id = $1 ORDER BY created_at DESC LIMIT 1", [requestId]);
    return { session: rows[0]?.session ?? "", metadata: gateway.created.at(-1)?.metadata, intent: `pi_${randomUUID().replaceAll("-", "")}` };
  }

  const session = (page: Page, paymentStatus: "paid" | "unpaid", amount = 50_000) => ({
    id: page.session, payment_status: paymentStatus, amount_total: amount, currency: "gbp", payment_intent: page.intent, metadata: page.metadata,
  });
  const refund = (page: Page, amount: number) => ({
    id: `ch_${randomUUID().replaceAll("-", "")}`, payment_intent: page.intent, amount_captured: 50_000, amount_refunded: amount,
    currency: "gbp", created: Math.floor(Date.now() / 1000), paid: true,
  });

  /** How many of the routes' own connections are waiting on a lock. */
  async function waiting(): Promise<number> {
    const { rows } = await pool.query<{ n: number }>(
      "SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND application_name = $1 AND wait_event_type = 'Lock'",
      [connectionName]);
    return rows[0]?.n ?? 0;
  }

  /**
   * Holds a row as another writer would, starts the requests one after
   * another, each waiting behind the hold before the next starts, runs
   * `meanwhile` while they wait, then lets go and returns their answers.
   */
  async function behindAHold(lock: { readonly sql: string; readonly id: string }, requests: readonly (() => Promise<Reply<unknown>>)[],
    meanwhile: () => Promise<void> = () => Promise.resolve()): Promise<Reply<unknown>[]> {
    const holder = await pool.connect();
    const pending: Promise<Reply<unknown>>[] = [];
    try {
      await holder.query("BEGIN");
      await holder.query(lock.sql, [lock.id]);
      for (const request of requests) {
        pending.push(request());
        await expect.poll(waiting, { timeout: 10_000 }).toBe(pending.length);
      }
      await meanwhile();
      await holder.query("COMMIT");
      return await Promise.all(pending);
    } finally {
      await holder.query("ROLLBACK").catch(() => undefined);
      holder.release();
      await Promise.allSettled(pending);
    }
  }

  const theProposal = (f: AcceptedProposalFixture) => ({ sql: "SELECT id FROM proposals WHERE id = $1 FOR UPDATE", id: f.proposalId });

  describe("refused with what is due, and nothing changed", () => {
    it("archives as before when nothing was asked for or prepared", async () => {
      const f = await accepted();
      await archived(f);
      expect(await stored(f)).toEqual({ status: "archived", deleted: false, moves: ["archived"] });
    });

    it("while a deposit asked for is unpaid, whatever its pages did, and archives once the request is withdrawn", async () => {
      const f = await accepted();
      const requestId = await askedFor(f);
      refused(await archive(f), { deposit: "unpaid", contract: null });
      expect(await stored(f)).toEqual({ status: "accepted", deleted: false, moves: [] });
      // The client's link is as it was: they can still pay.
      expect((await clientDeposit(f)).body.data).toMatchObject({ payable: true, request: { id: requestId, state: "requested" } });

      // A page opened and left to lapse is still nothing paid.
      const page = await opened(f, requestId);
      expect(await stripeReports("checkout.session.expired", session(page, "unpaid"))).toBe("applied");
      refused(await archive(f), { deposit: "unpaid", contract: null });

      // The way on the desk offers: the deposit's own withdraw.
      expect((await withdraw(f, requestId)).status).toBe(200);
      await archived(f);
      expect(await stored(f)).toEqual({ status: "archived", deleted: false, moves: ["archived"] });
    });

    it("while a deposit withdrawn and asked for again is unpaid: the request in force decides, not the one before it", async () => {
      const f = await accepted();
      const first = await askedFor(f);
      expect((await withdraw(f, first)).status).toBe(200);
      const second = await askedFor(f);
      expect(second).not.toBe(first);
      refused(await archive(f), { deposit: "unpaid", contract: null });
      expect((await clientDeposit(f)).body.data).toMatchObject({ payable: true, request: { id: second, state: "requested" } });

      expect((await withdraw(f, second)).status).toBe(200);
      await archived(f);
    });

    it("while a bank payment waits for Stripe, and archives once Stripe confirms it", async () => {
      const f = await accepted();
      const requestId = await askedFor(f);
      const page = await opened(f, requestId);
      expect(await stripeReports("checkout.session.completed", session(page, "unpaid"))).toBe("applied");
      refused(await archive(f), { deposit: "paying", contract: null });
      // Money on its way cannot be withdrawn either: it waits for Stripe.
      expect((await withdraw(f, requestId)).body.code).toBe("DEPOSIT_SETTLING");
      expect(await stripeReports("checkout.session.async_payment_succeeded", session(page, "paid"))).toBe("applied");
      await archived(f);
    });

    it("again once a bank payment fails, as the client can pay again", async () => {
      const f = await accepted();
      const requestId = await askedFor(f);
      const page = await opened(f, requestId);
      expect(await stripeReports("checkout.session.completed", session(page, "unpaid"))).toBe("applied");
      expect(await stripeReports("checkout.session.async_payment_failed", session(page, "unpaid"))).toBe("applied");
      refused(await archive(f), { deposit: "unpaid", contract: null });
      expect((await clientDeposit(f)).body.data?.payable).toBe(true);
    });

    it("while Stripe reports another amount than the one asked for, until the venue withdraws the request", async () => {
      const f = await accepted();
      const requestId = await askedFor(f);
      const page = await opened(f, requestId);
      expect(await stripeReports("checkout.session.completed", session(page, "paid", 40_000))).toBe("applied");
      refused(await archive(f), { deposit: "mismatch", contract: null });
      expect((await withdraw(f, requestId)).status).toBe(200);
      await archived(f);
      // What Stripe reported stays on record for the venue and the client.
      expect((await staffDeposit(f)).body.data?.requests[0]).toMatchObject({ id: requestId, state: "mismatch" });
      expect((await clientDeposit(f)).body.data).toMatchObject({ payable: false, request: { id: requestId, state: "mismatch" } });
    });

    it("while the contract is unsigned, and archives once the client signs it", async () => {
      const f = await accepted();
      const version = await prepared(f);
      refused(await archive(f), { deposit: null, contract: "unsigned" });
      expect((await clientContract(f)).body.data?.contract).toMatchObject({ signature: null, signable: true });
      expect((await sign(f, version)).status).toBe(201);
      await archived(f);
    });

    it("while a later version is unsigned, though an earlier one was signed", async () => {
      const f = await accepted();
      const first = await prepared(f);
      expect((await sign(f, first)).status).toBe(201);
      const second = await prepared(f, `${TERMS}\n3. Music ends at midnight.`);
      refused(await archive(f), { deposit: null, contract: "unsigned" });
      expect((await sign(f, second)).status).toBe(201);
      await archived(f);
    });

    it("naming both when both are due", async () => {
      const f = await accepted();
      await askedFor(f);
      await prepared(f);
      refused(await archive(f), { deposit: "unpaid", contract: "unsigned" });
      expect(await stored(f)).toEqual({ status: "accepted", deleted: false, moves: [] });
    });
  });

  describe("once nothing is due, the records stay readable", () => {
    it.each<[string, number]>([
      ["paid", 0],
      ["paid and then refunded in part", 20_000],
      ["paid and then refunded in full", 50_000],
    ])("archives a deposit %s, and the venue and the client still read it", async (_, refunded) => {
      const f = await accepted();
      const requestId = await askedFor(f);
      const page = await opened(f, requestId);
      expect(await stripeReports("checkout.session.completed", session(page, "paid"))).toBe("applied");
      if (refunded > 0) expect(await stripeReports("charge.refunded", refund(page, refunded))).toBe("applied");
      const version = await prepared(f);
      expect((await sign(f, version)).status).toBe(201);
      await archived(f);

      const state = refunded === 0 ? "paid" : refunded < 50_000 ? "partially_refunded" : "refunded";
      const staff = (await staffDeposit(f)).body.data?.requests[0];
      expect(staff).toMatchObject({ id: requestId, state, amountMinor: 50_000 });
      expect(staff?.payments[0]?.paidAt).not.toBeNull();
      expect((await clientDeposit(f)).body.data).toMatchObject({ payable: false, request: { id: requestId, state } });
      expect((await staffContract(f)).body.data?.versions[0]?.signature).toMatchObject({ signerName: "Ada Client", documentHash: version.documentHash });
      expect((await clientContract(f)).body.data?.contract).toMatchObject({ signature: { signerName: "Ada Client" }, signable: false });
    });

    it("archives once the client signs the version that replaced one never signed, and keeps both on record", async () => {
      // Terms changed before the client signed: only the latest version can
      // be signed, so the first is left unsigned for good and is never owed.
      const f = await accepted();
      await prepared(f);
      const second = await prepared(f, `${TERMS}\n3. Music ends at midnight.`);
      expect(second.version).toBe(2);
      refused(await archive(f), { deposit: null, contract: "unsigned" });
      expect((await sign(f, second)).status).toBe(201);
      await archived(f);
      const versions = (await staffContract(f)).body.data?.versions ?? [];
      expect(versions.map((version) => [version.version, version.signature === null])).toEqual([[2, false], [1, true]]);
    });

    it("keeps recording what Stripe reports after the archive", async () => {
      const f = await accepted();
      const requestId = await askedFor(f);
      const page = await opened(f, requestId);
      expect(await stripeReports("checkout.session.completed", session(page, "paid"))).toBe("applied");
      await archived(f);
      expect(await stripeReports("charge.refunded", refund(page, 50_000))).toBe("applied");
      expect((await staffDeposit(f)).body.data?.requests[0]).toMatchObject({ id: requestId, state: "refunded" });
    });
  });

  describe("every other way out of accepted waits the same", () => {
    it.each(["withdrawn", "declined", "expired", "sent", "changes_requested", "draft"])("the admin's override to %s", async (status) => {
      const f = await accepted();
      const requestId = await askedFor(f);
      refused(await move(f, status, f.platformAdmin), { deposit: "unpaid", contract: null });
      expect(await stored(f)).toEqual({ status: "accepted", deleted: false, moves: [] });
      expect((await withdraw(f, requestId)).status).toBe(200);
      expect((await move(f, status, f.platformAdmin)).status).toBe(200);
    });

    it("the platform admin's delete, which the venue's own team never has", async () => {
      const f = await accepted();
      await prepared(f);
      expect((await call("DELETE", `/proposals/${f.proposalId}`, f.staff)).body.code).toBe("PROPOSAL_ACCEPTED_LOCKED");
      refused(await call("DELETE", `/proposals/${f.proposalId}`, f.platformAdmin), { deposit: null, contract: "unsigned" });
      expect(await stored(f)).toEqual({ status: "accepted", deleted: false, moves: [] });

      const clear = await accepted();
      expect((await call("DELETE", `/proposals/${clear.proposalId}`, clear.platformAdmin)).status).toBe(204);
      expect((await stored(clear)).deleted).toBe(true);
    });
  });

  describe("archived anyway with the contract unsigned: a second step the server holds", () => {
    it("archives on the second step, and records who did it, when, and that the contract was unsigned", async () => {
      const { f, version } = await refusedForTheSignature();
      const before = Date.now();
      const res = await anyway(f, version.id);
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      expect(res.body.data).toMatchObject({ status: "archived", linkOpen: true });
      expect(await stored(f)).toEqual({ status: "archived", deleted: false, moves: ["archived"] });

      // Read back where the desk reads every move: the history.
      const [moved, ...more] = await history(f);
      expect(more).toEqual([]);
      expect(moved).toMatchObject({ fromStatus: "accepted", toStatus: "archived", changedBy: who(f.staff), note: archivedUnsignedNote(1) });
      expect(Date.parse(moved?.createdAt ?? "")).toBeGreaterThanOrEqual(before - 5_000);

      // The contract stays on record, unsigned, and the client's link no longer offers it.
      expect((await staffContract(f)).body.data?.versions[0]).toMatchObject({ id: version.id, signature: null });
      expect((await clientContract(f)).body.data?.contract).toMatchObject({ signature: null, signable: false });
      expect((await sign(f, version)).status).not.toBe(201);
    });

    it("refuses an archive without the second step, whoever sends it", async () => {
      const { f, version } = await refusedForTheSignature();
      refused(await archive(f), { deposit: null, contract: "unsigned" }, version);
      refused(await move(f, "archived", f.platformAdmin), { deposit: null, contract: "unsigned" }, version);
      expect(await stored(f)).toEqual({ status: "accepted", deleted: false, moves: [] });
    });

    it("never past money due: a deposit still refuses, with the second step or without", async () => {
      const f = await accepted();
      const requestId = await askedFor(f);
      const version = await prepared(f);
      refused(await anyway(f, version.id), { deposit: "unpaid", contract: "unsigned" }, version);
      refused(await anyway(f, version.id, f.platformAdmin), { deposit: "unpaid", contract: "unsigned" }, version);
      expect(await stored(f)).toEqual({ status: "accepted", deleted: false, moves: [] });

      // Once the deposit is withdrawn, the signature alone is due, and the second step goes through.
      expect((await withdraw(f, requestId)).status).toBe(200);
      expect((await anyway(f, version.id)).status).toBe(200);
      expect((await history(f))[0]?.note).toBe(archivedUnsignedNote(1));

      // A deposit due with no contract at all: nothing for the step to name.
      const owing = await accepted();
      await askedFor(owing);
      refused(await anyway(owing, version.id), { deposit: "unpaid", contract: null });
      expect((await stored(owing)).status).toBe("accepted");
    });

    it("cannot be carried to another proposal, nor past a version prepared since the refusal", async () => {
      const { f: first, version: firstVersion } = await refusedForTheSignature();
      const { f: second, version: secondVersion } = await refusedForTheSignature();
      // The first proposal's step, sent for the second: refused, naming the second's own version.
      refused(await anyway(second, firstVersion.id), { deposit: null, contract: "unsigned" }, secondVersion);
      expect(await stored(second)).toEqual({ status: "accepted", deleted: false, moves: [] });

      // A new version prepared after the refusal: the step that named the old one no longer archives.
      const replaced = await prepared(first, `${TERMS}\n3. Music ends at midnight.`);
      refused(await anyway(first, firstVersion.id), { deposit: null, contract: "unsigned" }, replaced);
      expect(await stored(first)).toEqual({ status: "accepted", deleted: false, moves: [] });
      expect((await anyway(first, replaced.id)).status).toBe(200);
    });

    it("is refused to anyone not allowed to archive this proposal, and to any other move", async () => {
      const { f, version } = await refusedForTheSignature();
      expect((await anyway(f, version.id, f.otherStaff)).status).toBe(403);
      expect((await anyway(f, version.id, f.hallkeeper)).status).toBe(403);
      expect((await anyway(f, version.id, {})).status).toBe(401);
      // Named only to archive, and with no note of the caller's in place of the record's words.
      const elsewhere = await call("POST", `/proposals/${f.proposalId}/transition`, f.platformAdmin, { status: "withdrawn", unsignedContractVersionId: version.id });
      expect(elsewhere.status).toBe(400);
      expect((await anyway(f, version.id, f.staff, { note: "Client went quiet." })).status).toBe(400);
      expect(await stored(f)).toEqual({ status: "accepted", deleted: false, moves: [] });
    });

    it("archives as an ordinary archive, with no such record, once the client signs before the second step", async () => {
      const { f, version } = await refusedForTheSignature();
      expect((await sign(f, version)).status).toBe(201);
      expect((await anyway(f, version.id)).status).toBe(200);
      expect((await history(f))[0]).toMatchObject({ toStatus: "archived", note: null });
    });

    it("names the version left unsigned when an earlier one was signed", async () => {
      const f = await accepted();
      expect((await sign(f, await prepared(f))).status).toBe(201);
      const second = await prepared(f, `${TERMS}\n3. Music ends at midnight.`);
      refused(await archive(f), { deposit: null, contract: "unsigned" }, second);
      expect((await anyway(f, second.id)).status).toBe(200);
      expect((await history(f))[0]?.note).toBe("Archived with contract version 2 unsigned.");
    });

    it("names the person who did it to the venue's team, and to nobody else", async () => {
      const { f, version } = await refusedForTheSignature();
      expect((await anyway(f, version.id)).status).toBe(200);
      expect((await history(f))[0]).toMatchObject({ changedBy: who(f.staff), changedByName: "Fixture staff" });
      expect((await call("GET", `/proposals/${f.proposalId}/history`, f.hallkeeper)).status).toBe(403);
      expect((await call("GET", `/proposals/${f.proposalId}/history`, f.otherStaff)).status).toBe(403);
      expect((await call("GET", `/proposals/${f.proposalId}/history`)).status).toBe(401);
      // An account closed since keeps its name on the record.
      await pool.query("UPDATE users SET clerk_id = NULL, display_name = NULL WHERE id = $1", [who(f.staff)]);
      expect((await history(f))[0]?.changedByName).toBe("Fixture staff");
    });

    it("refuses a typed note that reads as the record, whoever sends it and whatever the move", async () => {
      const f = await accepted();
      const transition = `/proposals/${f.proposalId}/transition`;
      for (const note of [archivedUnsignedNote(1), `  ${archivedUnsignedNote(3)} `]) {
        expect((await call("POST", transition, f.staff, { status: "archived", note })).status).toBe(400);
        expect((await call("POST", transition, f.platformAdmin, { status: "withdrawn", note })).status).toBe(400);
      }
      expect(await stored(f)).toEqual({ status: "accepted", deleted: false, moves: [] });
      // Words that only mention it are a note like any other.
      const said = await call("POST", transition, f.staff, { status: "archived", note: `Client asked: ${archivedUnsignedNote(1)}` });
      expect(said.status, JSON.stringify(said.body)).toBe(200);
    });

    it("tells a later press of the same move that it changed, an admin's too, and moves nothing again", async () => {
      const f = await accepted();
      expect((await move(f, "archived", f.platformAdmin)).status).toBe(200);
      // Read after the first press committed, as from another tab or after a lost answer.
      const again = await move(f, "archived", f.platformAdmin);
      expect(again.status, JSON.stringify(again.body)).toBe(409);
      expect(again.body.code).toBe("PROPOSAL_STATUS_CHANGED");
      expect((await move(f, "archived")).body.code).toBe("INVALID_TRANSITION");
      expect(await stored(f)).toEqual({ status: "archived", deleted: false, moves: ["archived"] });
      // Archived once, from accepted: the client's link still opens.
      expect((await clientContract(f)).status).toBe(200);
    });

    it("archives nothing when its record cannot be written", async () => {
      const { f, version } = await refusedForTheSignature();
      const name = `refuse_history_${randomUUID().replaceAll("-", "")}`;
      await pool.query(`CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'the history refuses this row'; END $$`);
      await pool.query(`CREATE TRIGGER ${name} BEFORE INSERT ON proposal_status_history FOR EACH ROW WHEN (NEW.proposal_id = '${f.proposalId}') EXECUTE FUNCTION ${name}()`);
      try {
        expect((await anyway(f, version.id)).status).toBe(500);
      } finally {
        await pool.query(`DROP TRIGGER ${name} ON proposal_status_history`);
        await pool.query(`DROP FUNCTION ${name}()`);
      }
      expect(await stored(f)).toEqual({ status: "accepted", deleted: false, moves: [] });
      expect((await clientContract(f)).body.data?.contract).toMatchObject({ signature: null, signable: true });
    });
  });

  describe("at the same moment as the archive, in either order", () => {
    it("two second steps at once: one archive and one record", async () => {
      const { f, version } = await refusedForTheSignature();
      const [one, two] = await behindAHold(theProposal(f), [() => anyway(f, version.id), () => anyway(f, version.id, f.platformAdmin)]);
      expect([one?.status, two?.status], JSON.stringify([one?.body, two?.body])).toEqual([200, 409]);
      expect(two?.body.code).toBe("PROPOSAL_STATUS_CHANGED");
      expect(await stored(f)).toEqual({ status: "archived", deleted: false, moves: ["archived"] });
      expect((await history(f)).map((moved) => [moved.changedBy, moved.note])).toEqual([[who(f.staff), archivedUnsignedNote(1)]]);
    }, 30_000);

    it("a deposit asked for as the second step is taken: whichever holds the proposal first decides, never archived unpaid", async () => {
      const first = await refusedForTheSignature();
      const [archivedFirst, askedSecond] = await behindAHold(theProposal(first.f), [() => anyway(first.f, first.version.id), () => ask(first.f)]);
      expect(archivedFirst?.status, JSON.stringify(archivedFirst?.body)).toBe(200);
      expect(askedSecond?.status).toBe(409);
      expect((await staffDeposit(first.f)).body.data?.requests).toEqual([]);

      const second = await refusedForTheSignature();
      const [askedFirst, archivedSecond] = await behindAHold(theProposal(second.f), [() => ask(second.f), () => anyway(second.f, second.version.id)]);
      expect(askedFirst?.status, JSON.stringify(askedFirst?.body)).toBe(201);
      refused(archivedSecond, { deposit: "unpaid", contract: "unsigned" }, second.version);
      expect(await stored(second.f)).toEqual({ status: "accepted", deleted: false, moves: [] });
    }, 30_000);

    it("a deposit asked for: whichever holds the proposal first decides, and it is never archived unpaid", async () => {
      // The archive first: archived, and the request refused.
      const first = await accepted();
      const [archivedFirst, askedSecond] = await behindAHold(theProposal(first), [() => archive(first), () => ask(first)]);
      expect(archivedFirst?.status, JSON.stringify(archivedFirst?.body)).toBe(200);
      expect(askedSecond?.status).toBe(409);
      expect((await staffDeposit(first)).body.data?.requests).toEqual([]);

      // The request first: asked for, and the archive refused with it.
      const second = await accepted();
      const [askedFirst, archivedSecond] = await behindAHold(theProposal(second), [() => ask(second), () => archive(second)]);
      expect(askedFirst?.status, JSON.stringify(askedFirst?.body)).toBe(201);
      refused(archivedSecond, { deposit: "unpaid", contract: null });
      expect((await stored(second)).status).toBe("accepted");
    }, 30_000);

    it("a contract prepared: whichever holds the proposal first decides, and it is never archived unsigned", async () => {
      const first = await accepted();
      const [archivedFirst, preparedSecond] = await behindAHold(theProposal(first), [() => archive(first), () => prepare(first)]);
      expect(archivedFirst?.status, JSON.stringify(archivedFirst?.body)).toBe(200);
      expect(preparedSecond?.status).toBe(409);
      expect((await staffContract(first)).body.data?.versions).toEqual([]);

      const second = await accepted();
      const [preparedFirst, archivedSecond] = await behindAHold(theProposal(second), [() => prepare(second), () => archive(second)]);
      expect(preparedFirst?.status, JSON.stringify(preparedFirst?.body)).toBe(201);
      refused(archivedSecond, { deposit: null, contract: "unsigned" });
      expect((await stored(second)).status).toBe("accepted");
    }, 30_000);

    it("a payment landing: refused while it is on its way, archived once it lands, never archived unpaid", async () => {
      // Landed first: the archive goes through.
      const first = await accepted();
      const firstPage = await opened(first, await askedFor(first));
      expect(await stripeReports("checkout.session.completed", session(firstPage, "paid"))).toBe("applied");
      await archived(first);

      // Still on its way as the archive is pressed (Stripe's report waits on
      // the payment's row): refused, and once it lands the next press archives.
      const second = await accepted();
      const page = await opened(second, await askedFor(second));
      const [landed] = await behindAHold({ sql: "SELECT id FROM deposit_payments WHERE stripe_checkout_session_id = $1 FOR UPDATE", id: page.session },
        [async () => ({ status: 200, body: { data: await stripeReports("checkout.session.completed", session(page, "paid")) } })],
        async () => { refused(await archive(second), { deposit: "unpaid", contract: null }); });
      expect(landed?.body.data).toBe("applied");
      await archived(second);
    }, 30_000);

    it("a signature given: whichever holds the proposal first decides, and it is never archived unsigned", async () => {
      // Signed first: the archive after it goes through.
      const first = await accepted();
      const firstVersion = await prepared(first);
      const [signedFirst, archivedSecond] = await behindAHold(theProposal(first), [() => sign(first, firstVersion), () => archive(first)]);
      expect(signedFirst?.status, JSON.stringify(signedFirst?.body)).toBe(201);
      expect(archivedSecond?.status, JSON.stringify(archivedSecond?.body)).toBe(200);

      // The archive first: refused, and the signature after it is kept; the next press archives.
      const second = await accepted();
      const version = await prepared(second);
      const [archivedFirst, signedSecond] = await behindAHold(theProposal(second), [() => archive(second), () => sign(second, version)]);
      refused(archivedFirst, { deposit: null, contract: "unsigned" }, version);
      expect(signedSecond?.status, JSON.stringify(signedSecond?.body)).toBe(201);
      await archived(second);
    }, 30_000);

    it("a new contract version prepared as the client signs the one before: the client is told it changed, and nothing is kept", async () => {
      const f = await accepted();
      const first = await prepared(f);
      const [preparedFirst, signedSecond] = await behindAHold(theProposal(f),
        [() => prepare(f, `${TERMS}\n3. Music ends at midnight.`), () => sign(f, first)]);
      expect(preparedFirst?.status, JSON.stringify(preparedFirst?.body)).toBe(201);
      expect(signedSecond?.status, JSON.stringify(signedSecond?.body)).toBe(409);
      expect(signedSecond?.body.code).toBe("CONTRACT_VERSION_CHANGED");
      expect(await signatureKept(first)).toBe(false);
      expect(await signedNotices(f)).toBe(0);
    }, 30_000);

    it("a signature given as the second step is taken: whichever holds the proposal first stands whole", async () => {
      // Signed first: the second step is an ordinary archive, with no record of a contract unsigned.
      const first = await refusedForTheSignature();
      const [signedFirst, anywaySecond] = await behindAHold(theProposal(first.f),
        [() => sign(first.f, first.version), () => anyway(first.f, first.version.id)]);
      expect(signedFirst?.status, JSON.stringify(signedFirst?.body)).toBe(201);
      expect(anywaySecond?.status, JSON.stringify(anywaySecond?.body)).toBe(200);
      expect((await history(first.f)).map((moved) => moved.note)).toEqual([null]);
      expect(await signedNotices(first.f)).toBeGreaterThan(0);

      // Archived first: the client is told the contract can no longer be signed here, nothing is
      // kept, and the team is told of no signature.
      const second = await refusedForTheSignature();
      const [anywayFirst, signedSecond] = await behindAHold(theProposal(second.f),
        [() => anyway(second.f, second.version.id), () => sign(second.f, second.version)]);
      expect(anywayFirst?.status, JSON.stringify(anywayFirst?.body)).toBe(200);
      expect(signedSecond?.status, JSON.stringify(signedSecond?.body)).toBe(409);
      expect(signedSecond?.body.code).toBe("CONTRACT_NOT_SIGNABLE");
      expect(await signatureKept(second.version)).toBe(false);
      expect(await signedNotices(second.f)).toBe(0);
      expect((await history(second.f))[0]?.note).toBe(archivedUnsignedNote(1));
    }, 30_000);

    it("a request withdrawn: refused while the withdrawal is on its way, archived once it is made", async () => {
      const first = await accepted();
      expect((await withdraw(first, await askedFor(first))).status).toBe(200);
      await archived(first);

      // The withdrawal waits on the request's row as the archive is pressed.
      const second = await accepted();
      const requestId = await askedFor(second);
      const [withdrawn] = await behindAHold({ sql: "SELECT id FROM proposal_deposit_requests WHERE id = $1 FOR UPDATE", id: requestId },
        [() => withdraw(second, requestId)],
        async () => { refused(await archive(second), { deposit: "unpaid", contract: null }); });
      expect(withdrawn?.status, JSON.stringify(withdrawn?.body)).toBe(200);
      await archived(second);
    }, 30_000);
  });
});
