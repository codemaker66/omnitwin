import { randomUUID } from "node:crypto";
import type { FastifyInstance, FastifyReply } from "fastify";
import { besideTheRequest } from "../db/connection-wait.js";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import {
  CurrencySchema,
  DEPOSIT_HOLDING_STATES,
  DEPOSIT_PAYABLE_STATES,
  DEPOSIT_SETTLING_STATES,
  RequestDepositSchema,
  StartDepositCheckoutSchema,
  depositAmount,
  paymentTotals,
  recordsShutCardPage,
  type ClientDepositView,
  type ClientLetters,
  type DepositRequestView,
  type EarlierDeposit,
  type StaffDepositView,
} from "@omnitwin/types";
import { depositPayments, proposalDepositRequests, proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { authenticate } from "../middleware/auth.js";
import { canManageCommercial } from "../utils/query.js";
import { CHECKOUT_SESSION_LIFETIME_MS, type DepositPayments } from "../services/payments/deposit-gateway.js";
import { paymentRowState } from "../services/payments/deposit-ledger.js";
import { closeCardPages } from "../services/payments/hand-payments.js";
import { movementsOf, recordedPayments } from "../services/payments/recorded-payments.js";
import { acceptedVersion, depositAvailability, proposalDepositViews, requestIntegrity, requestView } from "../services/deposits.js";
import { proposalClient } from "../services/proposal-client.js";
import { clientLetters, depositLetterKey, letterClient, sendDepositLetter, writeLetterDown } from "../services/client-letters.js";
import { notifyCommercialTeam } from "../services/commercial-notifications.js";
import { proposalDeskPath } from "../services/client-answer-notice.js";
import { resolveProposalShareToken } from "./proposals.js";

// ---------------------------------------------------------------------------
// Deposits (Plan 19 L5; goal 06 S6), in Stripe TEST MODE.
//
// Staff, on an accepted proposal (the venue's commercial roles, as every other
// proposal route):
//   GET  /proposals/:id/deposit                       every request and attempt
//   POST /proposals/:id/deposit                       ask for one: an amount, or a
//                                                     percentage of the accepted quote;
//                                                     with `emailTo`, the client is
//                                                     emailed that it is asked for
//   POST /proposals/:id/deposit/:requestId/cancel     withdraw an unpaid request
//
// The client, through their share link:
//   GET  /proposal-share/:token/deposit               the request in force
//   POST /proposal-share/:token/deposit/checkout      open (or reopen) Stripe's
//                                                     checkout page and go to it
//
// Every request is figured from the accepted version (sent_version) and is
// checked against it again before Stripe is asked for anything: a request
// that no longer matches what was accepted is never charged. Only the venue
// whose Stripe account the key belongs to (STRIPE_DEPOSIT_VENUE_SLUG) offers
// deposits; for any other venue the routes say deposits are off. Paying a
// deposit confirms nothing in the Diary: accepted price, payment and a
// confirmed booking stay separate states (goal 06).
//
// Another is asked for once every page of those withdrawn before is known to be
// closed at Stripe, and while no money is held on any of them.
//
// A deposit the venue took itself (routes/payments.ts) is as paid as one paid
// on Stripe's page: while such money is on record against a request it is not
// withdrawn, and no page is opened to pay it a second time.
// ---------------------------------------------------------------------------

const IdParam = z.object({ id: z.uuid() });
const RequestParam = z.object({ id: z.uuid(), requestId: z.uuid() });
const ShareTokenParam = z.object({ token: z.string().min(32).max(96).regex(/^[A-Za-z0-9_-]+$/u) });

type DepositTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Reader = Pick<Database, "select">;

const DEPOSITS_OFF = {
  error: "Deposits are not set up for this venue.",
  code: "DEPOSITS_OFF",
} as const;

const VERSION_CHANGED = {
  error: "The accepted version is not the one this was asked from. Reload the proposal to see it.",
  code: "PROPOSAL_VERSION_CHANGED",
} as const;

/** The client's address is not the one that was named beside the press. */
const ADDRESS_CHANGED = {
  error: "The client's address has changed since you opened this, so nothing was asked for. Check whom it goes to, then ask again.",
  code: "CLIENT_ADDRESS_CHANGED",
} as const;

/** Says the team knows only when their notice is written: a client who reads that they do waits for them. */
function amountMismatch(told: boolean): { readonly error: string; readonly code: "DEPOSIT_AMOUNT_MISMATCH" } {
  return {
    error: `This deposit no longer matches the proposal that was accepted, so it cannot be paid. ${told ? "The venue team has been told." : "Please tell the venue team."}`,
    code: "DEPOSIT_AMOUNT_MISMATCH",
  };
}

const PROVIDER_UNAVAILABLE = {
  error: "Stripe did not open the payment page. Nothing was charged. Please try again in a moment.",
  code: "PAYMENT_PROVIDER_UNAVAILABLE",
} as const;

/** Stripe has taken the payment; the webhook has not told us yet. */
const PAID_PENDING = {
  error: "Stripe has a payment for this deposit. It shows here as soon as Stripe confirms it.",
  code: "DEPOSIT_SETTLING",
} as const;

/** Staff ask for another deposit, and Stripe has a payment for the one they withdrew that it has not reported yet. */
const PAID_BEFORE_REPORT = {
  error: "The client has paid, or is paying, the deposit that was withdrawn, so no other was asked for. The payment shows here once Stripe confirms it. Refund it in full in Stripe before asking for another.",
  code: "DEPOSIT_HELD",
} as const;

/** The same, and Stripe gave no answer about a page the client may still have open. */
const NOT_KNOWN_CLOSED = {
  error: "Stripe could not be reached to close the payment page of the deposit that was withdrawn, so nothing was asked for. Try again in a moment.",
  code: "PAYMENT_PROVIDER_UNAVAILABLE",
} as const;

const REFUSAL_WORDS: Readonly<Record<"no_quote" | "zero_total" | "over_total" | "under_minimum", string>> = {
  no_quote: "The accepted version has no quote to take a deposit from.",
  zero_total: "The accepted quote comes to nothing, so there is no deposit to take.",
  over_total: "A deposit cannot be more than the accepted quote.",
  under_minimum: "Stripe cannot take a payment this small. The smallest is £0.30.",
};

function isUniqueViolation(error: unknown): boolean {
  const code = (error as { code?: unknown; cause?: { code?: unknown } }).code
    ?? (error as { cause?: { code?: unknown } }).cause?.code;
  return code === "23505";
}

async function liveProposal(db: Pick<Database, "select">, id: string) {
  const [proposal] = await db.select().from(proposals)
    .where(and(eq(proposals.id, id), isNull(proposals.deletedAt)))
    .limit(1);
  return proposal;
}

/** A proposal's requests as they stand, the newest first: each with its attempts, what the venue recorded against it, and who holds money on it. */
async function depositsOf(db: Reader, proposalId: string) {
  const requests = await db.select().from(proposalDepositRequests)
    .where(eq(proposalDepositRequests.proposalId, proposalId))
    .orderBy(desc(proposalDepositRequests.createdAt));
  const attempts = requests.length === 0 ? [] : await db.select().from(depositPayments)
    .where(inArray(depositPayments.depositRequestId, requests.map((row) => row.id)))
    .orderBy(desc(depositPayments.createdAt));
  const records = await recordedPayments(db, [proposalId]);
  return requests.map((row) => {
    const own = attempts.filter((attempt) => attempt.depositRequestId === row.id);
    const movements = movementsOf(records, row.id);
    const heldBy = own.some((attempt) => DEPOSIT_HOLDING_STATES.includes(paymentRowState(attempt))) ? "stripe" as const
      : paymentTotals(movements).heldMinor > 0 ? "venue" as const : null;
    return { row, attempts: own, movements, heldBy };
  });
}

/** Whether money is held on a request the venue has withdrawn: no other is paid beside it. */
async function heldOnWithdrawn(db: Reader, proposalId: string): Promise<boolean> {
  return (await depositsOf(db, proposalId)).some(({ row, heldBy }) => row.cancelledAt !== null && heldBy !== null);
}

/** What the venue recorded against this request itself. */
async function movementsOn(db: Reader, request: Pick<typeof proposalDepositRequests.$inferSelect, "id" | "proposalId">) {
  return movementsOf(await recordedPayments(db, [request.proposalId]), request.id);
}

/** The venue holds money it recorded against the deposit: its own team gives that back, not Stripe. */
const HELD_BY_HAND = {
  error: "Money is recorded against this deposit. Record it as given back, or take the record back if it is wrong; the deposit can then be withdrawn.",
  code: "DEPOSIT_RECORDED",
} as const;

/** The client's page, where the venue has already written money down against the deposit. */
const MET_BY_HAND = {
  error: "The venue has recorded a payment towards this deposit, so it cannot be paid here. Reload the page to see it.",
  code: "DEPOSIT_RECORDED",
} as const;

/** The client's page, while money of theirs is held on a request withdrawn since. */
const HELD_BEFORE = {
  error: "The venue has a payment from you for a deposit it has since withdrawn, so this one cannot be paid now. Please ask the venue team.",
  code: "DEPOSIT_SETTLING",
} as const;

/** The request's row, held until the transaction ends. */
async function holdRequest(tx: DepositTransaction, id: string) {
  const [row] = await tx.select().from(proposalDepositRequests).where(eq(proposalDepositRequests.id, id)).limit(1).for("update");
  return row;
}

export async function proposalDepositRoutes(
  server: FastifyInstance,
  opts: { db: Database; payments: DepositPayments },
): Promise<void> {
  const { db, payments } = opts;

  server.get("/:id/deposit", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const proposal = await liveProposal(db, params.data.id);
    if (proposal === undefined) return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    if (!canManageCommercial(request.user, proposal.venueId)) return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    const view: StaffDepositView = {
      availability: await depositAvailability(db, payments, proposal.venueId),
      requests: await proposalDepositViews(db, proposal.id),
    };
    const letters: ClientLetters = {
      client: await letterClient(db, proposal),
      sent: await clientLetters(db, new Map(view.requests.map(({ id }) => [depositLetterKey(proposal.id, id), id]))),
    };
    return { data: view, letters };
  });

  server.post("/:id/deposit", { preHandler: [authenticate] }, async (request, reply) => {
    const params = IdParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const body = RequestDepositSchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: body.error.issues });
    const proposal = await liveProposal(db, params.data.id);
    if (proposal === undefined) return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    if (!canManageCommercial(request.user, proposal.venueId)) return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });
    const availability = await depositAvailability(db, payments, proposal.venueId);
    if (availability === "off") return reply.status(409).send(DEPOSITS_OFF);
    if (proposal.status !== "accepted") {
      return reply.status(422).send({ error: "A deposit can be asked for once the client has accepted the proposal.", code: "NOT_ACCEPTED" });
    }
    const accepted = await acceptedVersion(db, proposal);
    if (accepted === null) {
      request.log.error({ proposalId: proposal.id }, "accepted proposal version could not be read");
      return reply.status(422).send({ error: "The accepted version could not be read.", code: "ACCEPTED_VERSION_UNREADABLE" });
    }
    if (body.data.version !== accepted.version) return reply.status(409).send(VERSION_CHANGED);
    const amount = depositAmount(body.data, accepted.quote);
    if (!amount.ok) return reply.status(422).send({ error: REFUSAL_WORDS[amount.refusal], code: `DEPOSIT_${amount.refusal.toUpperCase()}` });
    const quote = accepted.quote;
    if (quote === null) return reply.status(422).send({ error: REFUSAL_WORDS.no_quote, code: "DEPOSIT_NO_QUOTE" });
    // Pages of withdrawn requests that Stripe has said are closed, for this press.
    const closed = new Set<string>();
    const askOnce = () => db.transaction(async (tx) => {
      // Held, and read again: a proposal moved on since (archived, say) or
      // given another accepted version is not asked to pay.
      const [held] = await tx.select().from(proposals).where(eq(proposals.id, proposal.id)).limit(1).for("update");
      if (held?.status !== "accepted" || held.sentVersion !== accepted.version || held.deletedAt !== null) return "changed" as const;
      // The letter goes to whom the button named, or to nobody. Where there is nobody to write to by now, the deposit is asked for all the same.
      const to = body.data.emailTo === undefined ? null : (await letterClient(tx, held)).to;
      if (to !== null && to !== body.data.emailTo) return "address" as const;
      // Its requests too: one being withdrawn at this moment is looked at once it is, with the page it leaves.
      await tx.select({ id: proposalDepositRequests.id }).from(proposalDepositRequests)
        .where(eq(proposalDepositRequests.proposalId, proposal.id)).orderBy(asc(proposalDepositRequests.id)).for("update");
      const asked = await depositsOf(tx, proposal.id);
      // Money already paid on this proposal (on a request withdrawn as the
      // client paid, say) is refunded before another deposit is asked for.
      if (asked.some(({ heldBy }) => heldBy === "stripe")) return "held" as const;
      // Nor while the venue holds money it recorded against a deposit withdrawn since (a record of it given back, taken back).
      if (asked.some(({ row, heldBy }) => row.cancelledAt !== null && heldBy === "venue")) return "recorded" as const;
      if (asked.some(({ row }) => row.cancelledAt === null)) return "already" as const;
      // Nor while a page of one withdrawn may still take money: Stripe is asked, with nothing held, and all this is looked at again.
      const open = asked.flatMap(({ attempts }) => attempts).filter((attempt) => DEPOSIT_PAYABLE_STATES.includes(paymentRowState(attempt)));
      const toClose = open.map((attempt) => attempt.stripeCheckoutSessionId).filter((session) => !closed.has(session));
      if (toClose.length > 0) return { kind: "open" as const, toClose };
      // Stripe has answered that these are closed: the record says so, as its own report will.
      if (open.length > 0) {
        await tx.update(depositPayments).set({ expiredAt: new Date(), updatedAt: new Date() }).where(inArray(depositPayments.id, open.map(({ id }) => id)));
      }
      try {
        const [row] = await tx.insert(proposalDepositRequests).values({
          venueId: proposal.venueId,
          proposalId: proposal.id,
          // The event the proposal holds, read under its lock, never its
          // plan's: a request is never on another event from its proposal.
          // A proposal not yet joined gives none; the join fills both.
          eventId: held.eventId,
          proposalVersion: accepted.version,
          proposalVersionHash: accepted.sourceHash,
          basis: body.data.basis,
          percentBasisPoints: body.data.basis === "percent" ? body.data.percentBasisPoints : null,
          quoteTotalMinor: quote.totalMinor,
          amountMinor: amount.amountMinor,
          currency: quote.currency,
          requestedBy: request.user.id,
        }).returning();
        if (row === undefined) throw new Error("deposit request insert returned no row");
        if (to !== null) await writeLetterDown(tx, depositLetterKey(proposal.id, row.id), to);
        return { kind: "asked" as const, row, to };
      } catch (error) {
        if (isUniqueViolation(error)) return "already" as const;
        throw error;
      }
    });
    let outcome = await askOnce();
    for (;;) {
      if (typeof outcome === "string" || outcome.kind !== "open") break;
      const { toClose } = outcome;
      const pages = await closeCardPages(payments, toClose, (sessionId, err) => {
        request.log.warn({ event: "deposit.close_failed", sessionId, err }, "a withdrawn deposit's checkout page could not be closed before another was asked for");
      });
      if (pages === "paid") return reply.status(409).send(PAID_BEFORE_REPORT);
      if (pages !== "closed") return reply.status(502).send(NOT_KNOWN_CLOSED);
      for (const session of toClose) closed.add(session);
      outcome = await askOnce();
    }
    if (outcome === "changed") return reply.status(409).send(VERSION_CHANGED);
    if (outcome === "address") return reply.status(409).send(ADDRESS_CHANGED);
    if (outcome === "held") {
      return reply.status(409).send({ error: "A deposit has been paid on this proposal already. Refund it in full in Stripe before asking for another.", code: "DEPOSIT_HELD" });
    }
    if (outcome === "recorded") {
      return reply.status(409).send({
        error: "Money is recorded against an earlier deposit on this proposal. Record it as given back, or take the record back if it is wrong, before asking for another.",
        code: "DEPOSIT_RECORDED",
      });
    }
    if (outcome === "already") {
      return reply.status(409).send({ error: "A deposit has already been asked for on this proposal. Withdraw it first to ask for another.", code: "DEPOSIT_ALREADY_REQUESTED" });
    }
    const { row, to } = outcome;
    const letter = to === null ? null : await sendDepositLetter(db, request.log, { request: row, to, senderId: request.user.id, testMode: availability === "test" });
    return reply.status(201).send({ data: requestView(row, [], []), letter });
  });

  server.post("/:id/deposit/:requestId/cancel", { preHandler: [authenticate] }, async (request, reply) => {
    const params = RequestParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid ID", code: "VALIDATION_ERROR" });
    const proposal = await liveProposal(db, params.data.id);
    if (proposal === undefined) return reply.status(404).send({ error: "Proposal not found", code: "NOT_FOUND" });
    if (!canManageCommercial(request.user, proposal.venueId)) return reply.status(403).send({ error: "Insufficient permissions", code: "FORBIDDEN" });

    // Withdrawn first, so no new page can be opened for it; then each page
    // still open is closed at Stripe, which says whether it was paid in the
    // meantime. Stripe, not our record (which can lag its webhook), decides.
    const outcome = await db.transaction(async (tx) => {
      const held = await holdRequest(tx, params.data.requestId);
      if (held?.proposalId !== proposal.id || held.venueId !== proposal.venueId) return "missing" as const;
      const attempts = await tx.select().from(depositPayments).where(eq(depositPayments.depositRequestId, held.id));
      if (attempts.some((attempt) => DEPOSIT_HOLDING_STATES.includes(paymentRowState(attempt)))) return "held" as const;
      // Read under the request's lock, which recording against it takes too.
      const movements = await movementsOn(tx, held);
      if (held.cancelledAt === null && paymentTotals(movements).heldMinor > 0) return "recorded" as const;
      const open = attempts.filter((attempt) => DEPOSIT_PAYABLE_STATES.includes(paymentRowState(attempt)))
        .map((attempt) => attempt.stripeCheckoutSessionId);
      // Withdrawn already, as after an answer that was lost: a page Stripe has
      // not said is closed is asked about again, so "withdrawn" is never the
      // answer while the client can still pay on it.
      if (held.cancelledAt !== null) return { row: held, attempts, movements, open };
      const [row] = await tx.update(proposalDepositRequests)
        .set({ cancelledAt: new Date(), cancelledBy: request.user.id })
        .where(eq(proposalDepositRequests.id, held.id))
        .returning();
      if (row === undefined) throw new Error("deposit request update returned no row");
      return { row, attempts, movements, open };
    });
    if (outcome === "missing") return reply.status(404).send({ error: "Deposit request not found", code: "NOT_FOUND" });
    if (outcome === "held") {
      return reply.status(409).send({ error: "The client has paid, or is paying, this deposit. Refund it in full in Stripe first; it can then be withdrawn.", code: "DEPOSIT_SETTLING" });
    }
    if (outcome === "recorded") return reply.status(409).send(HELD_BY_HAND);
    let paidMeanwhile = false;
    let unreachable = false;
    if (payments.status === "ready") {
      for (const sessionId of outcome.open) {
        try {
          if (await payments.gateway.closeCheckoutSession(sessionId) === "complete") paidMeanwhile = true;
        } catch (err) {
          unreachable = true;
          request.log.warn({ event: "deposit.close_failed", sessionId, err }, "a withdrawn deposit's checkout page could not be closed");
        }
      }
    } else if (outcome.open.length > 0) {
      // Nothing was asked of Stripe, so a page the client has open is still open.
      return reply.status(502).send({
        error: "Withdrawn, but deposits are switched off for this venue just now, so the payment page the client has open could not be closed. It closes by itself within an hour of being opened. Look in Stripe for a payment made on it.",
        code: "PAYMENT_PROVIDER_UNAVAILABLE",
      });
    }
    if (paidMeanwhile) {
      return reply.status(409).send({
        error: "The client paid as this was withdrawn. The payment stays on record and shows here once Stripe confirms it; refund it in Stripe if it should not stand.",
        code: "DEPOSIT_PAID_AS_WITHDRAWN",
      });
    }
    if (unreachable) {
      return reply.status(502).send({
        error: "Withdrawn, but Stripe could not be reached to close the payment page the client has open. If they pay on it, the payment is recorded and shown here.",
        code: "PAYMENT_PROVIDER_UNAVAILABLE",
      });
    }
    return { data: requestView(outcome.row, outcome.attempts, outcome.movements) };
  });
}

/** The client's request in force, or none. */
async function inForce(db: Pick<Database, "select">, proposalId: string) {
  const [row] = await db.select().from(proposalDepositRequests)
    .where(and(eq(proposalDepositRequests.proposalId, proposalId), isNull(proposalDepositRequests.cancelledAt)))
    .orderBy(desc(proposalDepositRequests.createdAt))
    .limit(1);
  return row;
}

/**
 * What the client's link shows: the request in force, else the latest
 * withdrawn request that a payment settled on, read only. A payment made is
 * never hidden from the person who made it: any other withdrawn request that
 * money came in on stands beside it, and while that is held nothing can be paid.
 */
async function clientView(
  db: Reader, mode: "test" | "live", proposal: { readonly id: string; readonly status: string },
): Promise<{ readonly data: ClientDepositView; readonly earlier: readonly EarlierDeposit[] }> {
  const deposits = (await depositsOf(db, proposal.id)).map((each) => ({ ...each, view: requestView(each.row, each.attempts, each.movements) }));
  const settledOn = ({ view }: { readonly view: DepositRequestView }): boolean => view.state !== "cancelled" && view.state !== "requested";
  const current = deposits.find(({ row }) => row.cancelledAt === null) ?? deposits.find(settledOn) ?? null;
  const earlier = deposits.filter((each) => each !== current && (each.heldBy !== null || settledOn(each)))
    .map(({ view, heldBy }) => ({ request: view, held: heldBy !== null }));
  const payable = current !== null && current.row.cancelledAt === null && proposal.status === "accepted" && !earlier.some(({ held }) => held)
    && !recordsShutCardPage(current.row.amountMinor, current.movements);
  return { data: { mode, request: current?.view ?? null, payable }, earlier };
}

export async function proposalShareDepositRoutes(
  server: FastifyInstance,
  opts: { db: Database; payments: DepositPayments },
): Promise<void> {
  const { db, payments } = opts;

  /**
   * The proposal behind a link that reads as accepted (an accepted proposal
   * the team has since archived still does), at a venue that takes deposits.
   * Reading needs no more; paying also needs the proposal still accepted.
   */
  async function resolve(token: string, reply: FastifyReply) {
    const resolved = await resolveProposalShareToken(db, token, reply.request.log);
    if (resolved?.presented !== "accepted") {
      void reply.status(404).send({ error: "Not found", code: "NOT_FOUND" });
      return null;
    }
    const mode = await depositAvailability(db, payments, resolved.proposal.venueId);
    if (mode === "off" || payments.status !== "ready") {
      void reply.status(404).send({ error: "Not found", code: "NOT_FOUND" });
      return null;
    }
    return { ...resolved, mode, payments };
  }

  server.get("/:token/deposit", async (request, reply) => {
    const params = ShareTokenParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid share token", code: "VALIDATION_ERROR" });
    const resolved = await resolve(params.data.token, reply);
    if (resolved === null) return reply;
    return clientView(db, resolved.mode, resolved.proposal);
  });

  server.post("/:token/deposit/checkout", {
    config: { rateLimit: { max: 20, timeWindow: "1 hour" } },
  }, async (request, reply) => {
    const params = ShareTokenParam.safeParse(request.params);
    if (!params.success) return reply.status(400).send({ error: "Invalid share token", code: "VALIDATION_ERROR" });
    const body = StartDepositCheckoutSchema.safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: "Validation failed", code: "VALIDATION_ERROR", details: body.error.issues });
    const resolved = await resolve(params.data.token, reply);
    if (resolved === null) return reply;
    const { proposal } = resolved;
    const gateway = resolved.payments.gateway;
    if (proposal.status !== "accepted") {
      return reply.status(409).send({ error: "This proposal is no longer taking payments here. Please contact the venue team.", code: "DEPOSIT_REQUEST_CHANGED" });
    }

    const row = await inForce(db, proposal.id);
    if (row?.id !== body.data.requestId) {
      return reply.status(409).send({ error: "This deposit request has changed. Reload the page to see the one in force.", code: "DEPOSIT_REQUEST_CHANGED" });
    }
    // Checked against the accepted version before Stripe is asked for anything.
    const accepted = await acceptedVersion(db, proposal);
    const integrity = requestIntegrity(row, accepted);
    if (!integrity.ok) {
      request.log.error({ event: "deposit.amount_mismatch", proposalId: proposal.id, depositRequestId: row.id, refusal: integrity.refusal }, "a deposit request no longer matches its accepted version");
      // A busy minute delays the team's notice rather than dropping it, and it
      // never holds the client's answer past the request's own time.
      let told = false;
      await besideTheRequest(async () => {
        try {
          told = await notifyCommercialTeam(db, {
            venueId: proposal.venueId,
            title: "Deposit could not be paid",
            body: `The client tried to pay the deposit on ${proposal.title}, but it no longer matches the version they accepted, so nothing was charged. Withdraw it and ask again.`,
            severity: "attention",
            actionPath: proposalDeskPath(proposal.id),
          }) > 0;
        } catch (err) {
          request.log.error({ event: "deposit.notice_failed", depositRequestId: row.id, err }, "the team could not be told of a deposit mismatch");
        }
      });
      return reply.status(409).send(amountMismatch(told));
    }

    const attempts = await db.select().from(depositPayments).where(eq(depositPayments.depositRequestId, row.id)).orderBy(desc(depositPayments.createdAt));
    if (attempts.some((attempt) => DEPOSIT_SETTLING_STATES.includes(paymentRowState(attempt)))) {
      return reply.status(409).send({ error: "This deposit has been paid, or is being paid.", code: "DEPOSIT_SETTLING" });
    }
    if (recordsShutCardPage(row.amountMinor, await movementsOn(db, row))) return reply.status(409).send(MET_BY_HAND);
    if (await heldOnWithdrawn(db, proposal.id)) return reply.status(409).send(HELD_BEFORE);
    // A checkout page still open for a while is the same page again. One
    // about to lapse is closed at Stripe before another is opened, and if
    // Stripe says it was paid (our record can lag its webhook) no second page
    // is opened: one request never has two pages that could both be paid.
    const reopenBy = Date.now() + 5 * 60 * 1000;
    const payable = attempts.filter((attempt) => DEPOSIT_PAYABLE_STATES.includes(paymentRowState(attempt)));
    const reusable = payable.find((attempt) => attempt.sessionExpiresAt.getTime() > reopenBy);
    if (reusable !== undefined) return { data: { url: reusable.checkoutUrl } };
    for (const lapsing of payable) {
      let closed: "closed" | "complete";
      try {
        closed = await gateway.closeCheckoutSession(lapsing.stripeCheckoutSessionId);
      } catch (err) {
        request.log.error({ event: "deposit.close_failed", sessionId: lapsing.stripeCheckoutSessionId, err }, "a lapsing checkout page could not be closed");
        return reply.status(502).send(PROVIDER_UNAVAILABLE);
      }
      if (closed === "complete") return reply.status(409).send(PAID_PENDING);
    }

    const paymentId = randomUUID();
    const client = await proposalClient(db, proposal);
    // Back to a page with no share token in its address: Stripe keeps these
    // URLs and shows the cancel one on its page, and the token is the
    // client's key to their proposal. The browser that left keeps the token
    // for this tab and returns to it (pages/DepositReturnPage.tsx).
    const back = `${resolved.payments.frontendUrl}/deposit-return`;
    let session;
    try {
      session = await gateway.createCheckoutSession({
        amountMinor: row.amountMinor,
        currency: CurrencySchema.parse(row.currency),
        description: `Deposit: ${accepted?.title ?? proposal.title}`.slice(0, 200),
        customerEmail: client.email,
        successUrl: `${back}?outcome=returned`,
        cancelUrl: `${back}?outcome=left`,
        expiresAt: new Date(Date.now() + CHECKOUT_SESSION_LIFETIME_MS),
        metadata: { venue_id: proposal.venueId, proposal_id: proposal.id, deposit_request_id: row.id, deposit_payment_id: paymentId },
        idempotencyKey: `venviewer-deposit-${paymentId}`,
      });
    } catch (err) {
      request.log.error({ event: "deposit.checkout_failed", depositRequestId: row.id, err }, "Stripe did not open a checkout page");
      return reply.status(502).send(PROVIDER_UNAVAILABLE);
    }
    if (session.livemode && gateway.mode !== "live") {
      await gateway.closeCheckoutSession(session.id).catch(() => undefined);
      request.log.error({ event: "deposit.live_session_refused", depositRequestId: row.id }, "Stripe opened a live checkout page for a test-mode deployment");
      return reply.status(503).send({ error: "Payments are switched off for this deployment", code: "PAYMENTS_REFUSED" });
    }

    // Written under the request's lock, and only if nothing changed while
    // Stripe was asked: no lock is held across the call to Stripe.
    const closeUnneeded = async (): Promise<void> => {
      await gateway.closeCheckoutSession(session.id).catch((err: unknown) => {
        request.log.warn({ event: "deposit.close_failed", sessionId: session.id, err }, "an unneeded checkout page could not be closed");
      });
    };
    const written = await db.transaction(async (tx) => {
      const held = await holdRequest(tx, row.id);
      if (held === undefined || held.cancelledAt !== null) return { kind: "withdrawn" as const };
      const now = await tx.select().from(depositPayments).where(eq(depositPayments.depositRequestId, row.id)).orderBy(desc(depositPayments.createdAt));
      const settling = now.some((attempt) => DEPOSIT_SETTLING_STATES.includes(paymentRowState(attempt)));
      const other = now.find((attempt) => DEPOSIT_PAYABLE_STATES.includes(paymentRowState(attempt)) && attempt.sessionExpiresAt.getTime() > reopenBy);
      if (settling) return { kind: "settling" as const };
      if (recordsShutCardPage(held.amountMinor, await movementsOn(tx, held))) return { kind: "recorded" as const };
      if (await heldOnWithdrawn(tx, proposal.id)) return { kind: "held before" as const };
      if (other !== undefined) return { kind: "other" as const, url: other.checkoutUrl };
      await tx.insert(depositPayments).values({
        id: paymentId,
        venueId: proposal.venueId,
        depositRequestId: row.id,
        stripeCheckoutSessionId: session.id,
        checkoutUrl: session.url,
        sessionExpiresAt: session.expiresAt,
        livemode: session.livemode,
        amountMinor: row.amountMinor,
        currency: row.currency,
      });
      return { kind: "written" as const, url: session.url };
    }).catch(async (error: unknown) => {
      // Not known to be on record, so it must not be paid. If it was written
      // after all, Stripe's own event for a closed page puts the record right.
      await closeUnneeded();
      throw error;
    });
    // Ours is not needed: close it so it can never be paid.
    if (written.kind !== "written") await closeUnneeded();
    if (written.kind === "withdrawn") return reply.status(409).send({ error: "The venue team has withdrawn this deposit request.", code: "DEPOSIT_REQUEST_CHANGED" });
    if (written.kind === "settling") return reply.status(409).send({ error: "This deposit has been paid, or is being paid.", code: "DEPOSIT_SETTLING" });
    if (written.kind === "recorded") return reply.status(409).send(MET_BY_HAND);
    if (written.kind === "held before") return reply.status(409).send(HELD_BEFORE);
    return { data: { url: written.url } };
  });
}
