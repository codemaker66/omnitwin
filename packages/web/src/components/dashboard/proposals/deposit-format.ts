import { DEPOSIT_HOLDING_STATES, DEPOSIT_PAGE_LIFETIME_MS, DEPOSIT_PAYABLE_STATES, type DepositPaymentView, type DepositRequestView } from "@omnitwin/types";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { venueMoment } from "../enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// The deposit on the Proposals desk (Plan 19 L5), in the booker's words.
// ---------------------------------------------------------------------------

const PERCENT_INPUT = /^(\d{1,3})(?:\.(\d{1,2}))?%?$/u;

/** "25", "12.5" or "33.33%" as basis points (2,500; 1,250; 3,333), or null. */
export function parsePercentToBasisPoints(input: string): number | null {
  const match = PERCENT_INPUT.exec(input.trim());
  if (match === null) return null;
  const whole = Number(match[1]);
  const hundredths = Number((match[2] ?? "").padEnd(2, "0"));
  const points = whole * 100 + hundredths;
  return points >= 1 && points <= 10_000 ? points : null;
}

/** The deposit a percentage comes to, as the API figures it: a half penny rounds up. */
export function previewPercent(totalMinor: number, basisPoints: number): number {
  return Math.floor((totalMinor * basisPoints + 5_000) / 10_000);
}

function percentWords(basisPoints: number): string {
  return `${(basisPoints / 100).toLocaleString("en-GB", { maximumFractionDigits: 2 })}%`;
}

/** "£625.00, 25% of version 1's £2,500.00". */
export function depositAskedWords(request: DepositRequestView): string {
  const amount = formatMinorAsCurrency(request.amountMinor, request.currency);
  const total = formatMinorAsCurrency(request.quoteTotalMinor, request.currency);
  const share = request.basis === "percent" && request.percentBasisPoints !== null ? `${percentWords(request.percentBasisPoints)} of` : "against";
  return `${amount}, ${share} version ${String(request.proposalVersion)}'s ${total}`;
}

function when(iso: string | null): string {
  return iso === null ? "" : ` ${venueMoment(iso) ?? ""}`.trimEnd();
}

/**
 * What Stripe reported that is not what was asked for: no amount at all,
 * another currency (whose amount is left to Stripe to show), or another sum.
 */
function mismatchWords(payment: DepositPaymentView | null, asked: string, currency: string): string {
  if (payment === null || payment.amountReceivedMinor === null) return `Stripe reported a payment without its amount, against the ${asked} asked for.`;
  if (payment.currencyReceived !== undefined) return `Stripe reported a payment in ${payment.currencyReceived}, not the ${asked} asked for.`;
  return `Stripe reported ${formatMinorAsCurrency(payment.amountReceivedMinor, currency)} against the ${asked} asked for.`;
}

/**
 * Where a request stands, said from what Stripe has reported. `readOnly`: the
 * proposal was archived, so the client can no longer pay, and an unpaid
 * request is not waiting for them.
 */
export function depositStateWords(request: DepositRequestView, readOnly = false): string {
  const attempt: DepositPaymentView | null = request.payments[0] ?? null;
  const settled = request.payments.find((payment) => payment.state === request.state) ?? attempt;
  switch (request.state) {
    case "paid":
      return `Paid${when(settled?.paidAt ?? null)}.`;
    case "partially_refunded":
      return `Paid${when(settled?.paidAt ?? null)}. ${formatMinorAsCurrency(settled?.amountRefundedMinor ?? 0, request.currency)} refunded in Stripe.`;
    case "refunded":
      return "Paid, then refunded in full in Stripe.";
    case "processing":
      return "Not paid yet: a bank payment is on its way. Stripe confirms it in a few working days, and until then it can still fail.";
    case "mismatch":
      return `${mismatchWords(settled, formatMinorAsCurrency(request.amountMinor, request.currency), request.currency)} Check the payment in Stripe before relying on it.`;
    case "cancelled":
      return `Withdrawn${when(request.cancelledAt)}.`;
    case "requested":
      break;
  }
  if (readOnly) return "Not paid.";
  if (attempt === null) return "Waiting for the client. They have not opened the payment page.";
  switch (attempt.state) {
    case "declined":
      return `The client's last attempt was declined${attempt.failureMessage === null ? "." : `: ${attempt.failureMessage}`}`;
    case "failed":
      return "The client's bank payment failed. They can pay again from their link.";
    case "expired":
      return "The payment page lapsed unpaid. The client can open it again from their link.";
    default:
      return `The client opened the payment page${when(attempt.createdAt)}. Nothing is paid yet.`;
  }
}

/** An earlier request: when it was withdrawn, and what a payment made on it came to. */
export function earlierRequestWords(request: DepositRequestView): string {
  const words = depositStateWords(request);
  return request.cancelledAt === null || request.state === "cancelled" ? words : `Withdrawn${when(request.cancelledAt)}. ${words}`;
}

/**
 * The payment page a withdrawn request may have left open, or null. Stripe
 * says when it closes one; until it has, or the page's own hour is up, the
 * client can still pay on it. `at`: when the request was read.
 */
export function pageLeftOpen(request: DepositRequestView, at: number): DepositPaymentView | null {
  if (request.cancelledAt === null) return null;
  return request.payments.find((payment) => DEPOSIT_PAYABLE_STATES.includes(payment.state) && Date.parse(payment.createdAt) + DEPOSIT_PAGE_LIFETIME_MS > at) ?? null;
}

/** Whether Stripe has still to report what became of a page opened for the request: closed, or paid on. */
export function pageUnreported(request: DepositRequestView): boolean {
  return request.payments.some((payment) => DEPOSIT_PAYABLE_STATES.includes(payment.state));
}

/** "Stripe has not yet said that the payment page opened Tue 27 Oct, 12:00 is closed." and what that means. */
export function pageLeftOpenWords(page: DepositPaymentView): string {
  return `Stripe has not yet said that the payment page opened${when(page.createdAt)} is closed. It closes by itself within an hour of being opened. If the client pays on it before then, the payment shows here.`;
}

/** Whether an earlier request is one to keep in sight: money came in on it, or still can. */
export function earlierNeedsSight(request: DepositRequestView, at: number): boolean {
  return request.state === "mismatch" || request.payments.some((payment) => DEPOSIT_HOLDING_STATES.includes(payment.state)) || pageLeftOpen(request, at) !== null;
}

/**
 * Whether a request can still be withdrawn, by the API's own rule: in force,
 * and no attempt holding money. A refunded or mismatched attempt does not hold
 * the request, so the venue can withdraw it and ask again.
 */
export function depositWithdrawable(request: DepositRequestView): boolean {
  return request.cancelledAt === null && !request.payments.some((payment) => DEPOSIT_HOLDING_STATES.includes(payment.state));
}
