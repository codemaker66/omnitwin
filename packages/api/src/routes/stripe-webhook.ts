import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import { eq } from "drizzle-orm";
import { formatDepositMoney, paymentTotals, recordsShutCardPage, type DepositPaymentState } from "@omnitwin/types";
import { depositPayments, proposalDepositRequests, proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { besideTheRequest } from "../db/connection-wait.js";
import { STRIPE_API_VERSION, WebhookSignatureError, type DepositPayments } from "../services/payments/deposit-gateway.js";
import { parseStripeEvent } from "../services/payments/deposit-events.js";
import { applyStripeEvent, type LedgerOutcome } from "../services/payments/deposit-ledger.js";
import { movementsOf, recordedPayments } from "../services/payments/recorded-payments.js";
import { notifyCommercialTeam } from "../services/commercial-notifications.js";
import { proposalDeskPath } from "../services/client-answer-notice.js";
import { tellReadyBookings } from "../services/ready-notice.js";

// ---------------------------------------------------------------------------
// POST /webhooks/stripe — Stripe's reports on deposit payments (Plan 19 L5).
//
// The signature is verified against the raw body exactly as it arrived
// (fastify-raw-body), never a re-serialised parse, with Stripe's five-minute
// tolerance. Nothing is believed before it verifies; nothing is applied to a
// payment twice (stripe_events, written with the effect). A live-mode event
// is refused while payments are test-only. With deposits off the route does
// not exist; refused (a live key without the live flag), it answers 503 so
// the misconfiguration shows in Stripe's dashboard.
//
// 2xx tells Stripe to stop: a duplicate and an event about nothing of ours
// both answer 200, and the event is not applied again. That includes an event
// about a payment row not yet written, which cannot happen for one of ours:
// the client is given a checkout page only after its row has committed, and a
// refund that arrives before the payment's own report is matched through its
// PaymentIntent. A failure to apply answers 5xx and Stripe retries, for up to
// three days.
// ---------------------------------------------------------------------------

/** The states the venue team hears about the moment Stripe reports them. */
const ANNOUNCED: Readonly<Partial<Record<DepositPaymentState, { readonly title: string; readonly severity: "info" | "attention" }>>> = {
  paid: { title: "Deposit paid", severity: "info" },
  processing: { title: "Deposit payment processing", severity: "info" },
  failed: { title: "Deposit payment failed", severity: "attention" },
  partially_refunded: { title: "Deposit partly refunded", severity: "attention" },
  refunded: { title: "Deposit refunded", severity: "attention" },
  mismatch: { title: "Deposit payment does not match the request", severity: "attention" },
};

/**
 * Tells the venue's commercial team when a payment changes to a state they
 * act on, and of a further refund where their own record has money given back
 * of the same payment. After the commit and failure-isolated: the payment
 * record stands whether or not the notice is written.
 */
async function announce(db: Database, outcome: LedgerOutcome, logger: FastifyBaseLogger): Promise<void> {
  if (outcome.kind !== "applied") return;
  const stands = outcome.before === outcome.after;
  if (stands && outcome.refundedMoreMinor <= 0) return;
  const notice = ANNOUNCED[outcome.after];
  if (notice === undefined) return;
  try {
    const [row] = await db.select({
      proposalId: proposalDepositRequests.proposalId,
      requestId: proposalDepositRequests.id,
      title: proposals.title,
      amountMinor: depositPayments.amountMinor,
      currency: depositPayments.currency,
      amountRefundedMinor: depositPayments.amountRefundedMinor,
      amountReceivedMinor: depositPayments.amountReceivedMinor,
      currencyReceived: depositPayments.currencyReceived,
    })
      .from(depositPayments)
      .innerJoin(proposalDepositRequests, eq(proposalDepositRequests.id, depositPayments.depositRequestId))
      .innerJoin(proposals, eq(proposals.id, proposalDepositRequests.proposalId))
      .where(eq(depositPayments.id, outcome.paymentId))
      .limit(1);
    if (row === undefined) return;
    const asked = formatDepositMoney(row.amountMinor, row.currency);
    // Money the venue wrote down against it since keeps the client's page shut.
    const records = await recordedPayments(db, [row.proposalId]);
    const recorded = movementsOf(records, row.requestId);
    // Paid by card as well as written down: this notice is where the team hears of it.
    const { heldMinor } = paymentTotals(recorded);
    const twice = heldMinor > 0
      ? ` Your own record holds ${formatDepositMoney(heldMinor, row.currency)} for this deposit as well, so money may have to go back.` : "";
    // Written down as given back of this very payment: the two can be the same money, seen on a statement.
    const backMinor = records.reduce((sum, one) => (one.row.returnsCardId === outcome.paymentId && one.takenBackBy === null ? sum + one.row.amountMinor : sum), 0);
    if (stands && backMinor === 0) return;
    const backTwice = backMinor > 0
      ? ` Your own record has ${formatDepositMoney(backMinor, row.currency)} given back of the same payment. If that is the same money, take that record back.` : "";
    const payAgain = recordsShutCardPage(row.amountMinor, recorded)
      ? "Your own record of money for this deposit stands." : "They can pay again from their link.";
    const body = outcome.after === "mismatch"
      ? `Stripe reported ${row.amountReceivedMinor === null ? "a payment with no amount" : formatDepositMoney(row.amountReceivedMinor, row.currencyReceived ?? row.currency)} against the ${asked} deposit asked for on ${row.title}. Check the payment in Stripe before relying on it.`
      : outcome.after === "refunded" || outcome.after === "partially_refunded"
        ? `${formatDepositMoney(row.amountRefundedMinor, row.currency)} of the ${asked} deposit on ${row.title} was refunded in Stripe.${backTwice}`
        : outcome.after === "failed"
          ? `The ${asked} deposit on ${row.title} was not paid: the client's bank payment failed. ${payAgain}`
          : outcome.after === "processing"
            ? `The client has paid the ${asked} deposit on ${row.title} by a method that settles in a few days. It shows as paid once Stripe confirms it.${twice}`
            : `The client paid the ${asked} deposit on ${row.title}.${twice} Stripe test mode: no real money moved.`;
    await notifyCommercialTeam(db, {
      venueId: outcome.venueId,
      title: notice.title,
      body,
      severity: notice.severity,
      actionPath: proposalDeskPath(row.proposalId),
    });
  } catch (err) {
    logger.error({ event: "deposit.notice_failed", paymentId: outcome.paymentId, err }, "deposit payment recorded but the team's notice could not be written");
  }
}

/** A deposit that has just been paid may be the last thing a booking waited for (the venue's rule, T-1116). */
async function tellIfReady(db: Database, outcome: LedgerOutcome, logger: FastifyBaseLogger): Promise<void> {
  if (outcome.kind !== "applied" || outcome.after !== "paid" || outcome.before === "paid") return;
  try {
    const [request] = await db.select({ proposalId: proposalDepositRequests.proposalId }).from(proposalDepositRequests)
      .where(eq(proposalDepositRequests.id, outcome.depositRequestId)).limit(1);
    if (request !== undefined) await tellReadyBookings(db, request.proposalId, logger);
  } catch (err) {
    logger.error({ event: "booking.ready_notice_failed", paymentId: outcome.paymentId, err }, "a booking may be ready to confirm, and its notice could not be written");
  }
}

export async function stripeWebhookRoutes(
  server: FastifyInstance,
  opts: { db: Database; payments: DepositPayments },
): Promise<void> {
  const { db, payments } = opts;

  server.post("/stripe", {
    config: { rawBody: true, rateLimit: { max: 600, timeWindow: "1 minute" } },
  }, async (request, reply) => {
    if (payments.status === "off") {
      return reply.status(404).send({ error: "Not found", code: "NOT_FOUND" });
    }
    if (payments.status === "refused") {
      request.log.error({ event: "stripe.webhook_refused", reason: payments.reason }, "Stripe webhook refused: payments are not in an allowed mode");
      return reply.status(503).send({ error: "Payments are switched off for this deployment", code: "PAYMENTS_REFUSED" });
    }

    const raw = request.rawBody;
    if (raw === undefined) {
      return reply.status(400).send({ error: "The request body could not be read", code: "VALIDATION_ERROR" });
    }
    const header = request.headers["stripe-signature"];
    let verified: unknown;
    try {
      verified = payments.gateway.verifyWebhook(typeof raw === "string" ? Buffer.from(raw, "utf8") : raw, typeof header === "string" ? header : undefined);
    } catch (error) {
      if (error instanceof WebhookSignatureError) {
        request.log.warn({ event: "stripe.webhook_signature_invalid" }, "Stripe webhook signature did not verify");
        return reply.status(400).send({ error: "Invalid Stripe signature", code: "INVALID_SIGNATURE" });
      }
      throw error;
    }

    const parsed = parseStripeEvent(verified);
    if (parsed === null) {
      // Signed by Stripe yet not the shape this code reads: an API version
      // change, most likely. Loud, and refused, so Stripe shows it failing
      // and retries once the code reads it.
      request.log.error({ event: "stripe.webhook_unreadable" }, "A signed Stripe event did not have the shape deposits read");
      return reply.status(400).send({ error: "Unreadable Stripe event", code: "VALIDATION_ERROR" });
    }
    if (parsed.livemode && payments.gateway.mode !== "live") {
      request.log.error({ event: "stripe.webhook_live_refused", stripeEventId: parsed.id }, "A live-mode Stripe event reached a test-mode deployment");
      return reply.status(400).send({ error: "Live-mode events are refused: deposits are in test mode", code: "LIVE_EVENT_REFUSED" });
    }

    // Events come in the endpoint's API version, set in Stripe's dashboard.
    // Another version is read as long as its shape parses; said, so a drift
    // is seen before it matters.
    if (parsed.apiVersion !== null && parsed.apiVersion !== STRIPE_API_VERSION) {
      request.log.warn({ event: "stripe.webhook_api_version", apiVersion: parsed.apiVersion, expected: STRIPE_API_VERSION }, "Stripe webhook endpoint uses another API version");
    }
    const outcome = await applyStripeEvent(db, parsed, payments.gateway);
    // The team's notice: a busy minute delays it rather than dropping it, and
    // it never holds Stripe's answer past the request's own time.
    await besideTheRequest(() => announce(db, outcome, request.log));
    await besideTheRequest(() => tellIfReady(db, outcome, request.log));
    return reply.status(200).send({ received: true, outcome: outcome.kind });
  });
}
