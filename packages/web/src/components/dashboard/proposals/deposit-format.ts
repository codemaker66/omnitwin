import {
  DEPOSIT_HOLDING_STATES, DEPOSIT_PAGE_LIFETIME_MS, DEPOSIT_PAYABLE_STATES, depositByRecords, depositHeldTwice, depositRequestState,
  type DepositPaymentView, type DepositRequestState, type DepositRequestView, type ProposalPayments, type RecordedPayment,
} from "@omnitwin/types";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { paymentMethodWords } from "../../../lib/payment-words.js";
import { venueMoment } from "../enquiries/enquiry-desk-format.js";
import { dayWords, heldOn, movementOf, recordsOn, standsWith } from "./payment-format.js";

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

/** Where a request stands from Stripe's attempts alone. */
function stripeState(request: DepositRequestView): DepositRequestState {
  return depositRequestState(request.cancelledAt !== null, request.payments);
}

/**
 * Where a request stands now: from what Stripe reported and what the venue
 * recorded itself. `records` null: they could not be read, so what the API
 * made of both when the deposit was read stands.
 */
export function depositStanding(request: DepositRequestView, records: ProposalPayments | null): DepositRequestState {
  return records === null ? request.state : standsWith(request, records);
}

/** "£625.00 received by bank transfer on Tue 27 Oct 2026", or over how many payments. */
function receivedWords(received: readonly RecordedPayment[], currency: string): string {
  const total = formatMinorAsCurrency(received.reduce((sum, payment) => sum + payment.amountMinor, 0), currency);
  const [only] = received;
  if (only !== undefined && received.length === 1) {
    return [total, "received", paymentMethodWords(only.method), "on", dayWords(only.paidOn)].filter((word) => word !== null).join(" ");
  }
  return `${total} received in ${String(received.length)} payments`;
}

/** What the venue's own records say of a request; null while they say nothing. */
function recordedWords(request: DepositRequestView, records: ProposalPayments, open: boolean, pageOpen = false): string | null {
  const live = recordsOn(request.id, records).filter((payment) => payment.takenBack === null);
  const held = heldOn(request.id, records);
  const money = (minor: number): string => formatMinorAsCurrency(minor, request.currency);
  switch (depositByRecords(request.amountMinor, live.map(movementOf))) {
    case "paid": {
      const givenBack = live.some((payment) => payment.direction === "given_back");
      return givenBack ? `Paid: the venue holds ${money(held)} by its own record.` : `Paid: ${receivedWords(live, request.currency)}.`;
    }
    case "partially_refunded": return `Paid, and since then partly given back: the venue holds ${money(held)} by its own record.`;
    case "refunded": return "Paid, then given back in full, by the venue's own record.";
    case null: break;
  }
  if (held <= 0) return null;
  const due = `${money(request.amountMinor - held)} is still due`;
  return `${money(held)} of it is received, by the venue's own record.${open ? ` ${due}${pageOpen ? "." : ", and the client cannot pay that by card while part of it is recorded here."}` : ""}`;
}

/** What the API made of a deposit from records that this page could not read itself. */
function unreadRecordWords(state: DepositRequestState): string | null {
  switch (state) {
    case "paid": return "Paid, by the venue's own record.";
    case "partially_refunded": return "Paid, by the venue's own record, and since then partly given back.";
    case "refunded": return "Paid, then given back in full, by the venue's own record.";
    // Asked for still, though the card payment was given back: the venue holds a part itself.
    case "requested": return "Part of it is received, by the venue's own record, and the rest is still due.";
    default: return null;
  }
}

/**
 * Where a request stands, in words, from both sources. What the venue
 * recorded itself is never said to be Stripe's, nor the other way round, and
 * more held by the two together than the deposit asked for is said to be: one
 * of them may have to go back, until as much of it has.
 * `pageOpen`: a card page may still be open, so nothing says that the client
 * cannot pay by card.
 */
export function depositStandingWords(request: DepositRequestView, records: ProposalPayments | null, readOnly = false, pageOpen = false): string {
  const byStripe = stripeState(request);
  const stripeWords = (): string => depositStateWords({ ...request, state: byStripe }, readOnly);
  if (records === null) return (request.state === byStripe ? null : unreadRecordWords(request.state)) ?? stripeWords();
  // Paid by card, or on its way, it is paid whole: nothing of it is still due beside what is on record.
  const byCardToo = request.payments.some((payment) => DEPOSIT_HOLDING_STATES.includes(payment.state));
  const recorded = recordedWords(request, records, request.cancelledAt === null && !readOnly && !byCardToo, pageOpen);
  if (recorded === null) return stripeWords();
  if (byStripe === "requested" || byStripe === "cancelled") return recorded;
  const both = depositHeldTwice(request.amountMinor, request.payments, recordsOn(request.id, records).map(movementOf));
  const byCard = stripeWords().replace(/^(?:Paid|Not)\b/u, (first) => first.toLowerCase());
  return `${recorded} By card: ${byCard}${both ? " Both are on record, so one of the two may have to go back." : ""}`;
}

/** An earlier request: when it was withdrawn, and what a payment made on it came to. */
export function earlierRequestWords(request: DepositRequestView, records: ProposalPayments | null = null): string {
  const words = depositStandingWords(request, records);
  return request.cancelledAt === null || depositStanding(request, records) === "cancelled" ? words : `Withdrawn${when(request.cancelledAt)}. ${words}`;
}

/**
 * The payment page that may still be open though nobody should pay on it: the
 * request was withdrawn, or the venue wrote down money of its own for it.
 * Null where there is none. Stripe says when it closes one; until it has, or
 * the page's own hour is up, the client can still pay on it. `at`: when the
 * request was read.
 */
export function pageLeftOpen(request: DepositRequestView, at: number, records: ProposalPayments | null = null): DepositPaymentView | null {
  const shutByRecords = records !== null && recordedWords(request, records, false) !== null;
  if (request.cancelledAt === null && !shutByRecords) return null;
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
export function earlierNeedsSight(request: DepositRequestView, at: number, records: ProposalPayments | null = null): boolean {
  return request.state === "mismatch" || (records !== null && heldOn(request.id, records) > 0) || request.payments.some((payment) => DEPOSIT_HOLDING_STATES.includes(payment.state)) || pageLeftOpen(request, at) !== null;
}

/**
 * The money held on requests that were withdrawn, and what to do about it. The
 * API asks for no other deposit while there is any, and the client's link takes
 * no payment for one asked for all the same (`another`). Null where none is held.
 */
export function heldOnWithdrawnWords(requests: readonly DepositRequestView[], records: ProposalPayments | null, another: boolean): string | null {
  const withdrawn = requests.filter((request) => request.cancelledAt !== null);
  const attempts = withdrawn.flatMap((request) => request.payments);
  const money = (minor: number): string => formatMinorAsCurrency(minor, withdrawn[0]?.currency ?? "GBP");
  const paid = attempts.filter(({ state }) => state === "paid" || state === "partially_refunded").reduce((sum, { amountMinor, amountRefundedMinor }) => sum + amountMinor - amountRefundedMinor, 0);
  if (paid > 0) {
    return `The client paid by card on a request that was withdrawn, and ${money(paid)} of that is held. ${another
      ? "Until it is refunded in full in Stripe, their link takes no payment for the one below." : "Refund it in full in Stripe before asking for another."}`;
  }
  const onItsWay = attempts.find(({ state }) => state === "processing");
  if (onItsWay !== undefined) {
    return `A bank payment of ${money(onItsWay.amountMinor)} is on its way on a request that was withdrawn. ${another
      ? "Their link takes no payment for the one below meanwhile." : "No other can be asked for meanwhile."}`;
  }
  const recorded = records === null ? 0 : withdrawn.reduce((sum, request) => sum + Math.max(0, heldOn(request.id, records)), 0);
  if (recorded <= 0) return null;
  return `${money(recorded)} is recorded against a request that was withdrawn. Record it as given back, or take the record back if it is wrong${another
    ? ": until then the client's link takes no payment for the one below." : ", before asking for another."}`;
}

/**
 * Whether a request can still be withdrawn, by the API's own rule: in force,
 * and no money held on it, by an attempt or by the venue's own record. A
 * refunded or mismatched attempt does not hold the request, so the venue can
 * withdraw it and ask again.
 */
export function depositWithdrawable(request: DepositRequestView, records: ProposalPayments | null = null): boolean {
  if (records !== null && heldOn(request.id, records) > 0) return false;
  return request.cancelledAt === null && !request.payments.some((payment) => DEPOSIT_HOLDING_STATES.includes(payment.state));
}
