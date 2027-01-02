import {
  DEPOSIT_HOLDING_STATES, DEPOSIT_PAGE_LIFETIME_MS, DEPOSIT_PAYABLE_STATES, depositByRecords, depositHeldTwice, depositRequestState,
  type DepositPaymentView, type DepositRequestState, type DepositRequestView, type ProposalPayments, type RecordedPayment,
} from "@omnitwin/types";
import { formatMinorAsCurrency } from "../../../lib/money-input.js";
import { paymentMethodWords } from "../../../lib/payment-words.js";
import { venueMoment } from "../enquiries/enquiry-desk-format.js";
import { dayWords, heldOn, movementOf, recordsOn, standsWith } from "./payment-format.js";
import { issueOneTo } from "./proposals-desk-format.js";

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

/** How a payment by card went back: refunded in Stripe, or given back by the venue itself, which Stripe knows nothing of. */
function wentBackWords(payment: DepositPaymentView | null, state: "partially_refunded" | "refunded", currency: string, cardReturns: readonly RecordedPayment[] | null): string {
  const money = (minor: number): string => formatMinorAsCurrency(minor, currency);
  const [all, back] = [payment?.amountMinor ?? 0, payment?.amountRefundedMinor ?? 0];
  // The venue's records could not be read, so nobody can say here which of the two it was.
  if (cardReturns === null) return state === "refunded" ? "Paid, then given back in full." : `${money(back)} given back.`;
  const byVenue = cardReturns.reduce((sum, { takenBack, returnOf, amountMinor }) => (takenBack === null && returnOf?.id === payment?.id ? sum + amountMinor : sum), 0);
  if (state === "refunded") {
    if (byVenue === 0) return "Paid, then refunded in full in Stripe.";
    return `Paid, then given back in full, ${byVenue >= all ? "" : `${money(byVenue)} of it `}by the venue's own record.`;
  }
  if (byVenue === 0) return `${money(back)} refunded in Stripe.`;
  return `${back > byVenue ? `${money(back - byVenue)} refunded in Stripe and ` : ""}${money(byVenue)} given back by the venue itself.`;
}

/**
 * Where a request stands, said from what Stripe has reported. `readOnly`: the
 * proposal was archived, or its event is off, so an unpaid request is not
 * waiting for the client any more. `noLink`: every link they had is closed,
 * so they cannot pay until they are sent a new one. `cardReturns`: what the
 * venue gave back of it itself, null while that cannot be read.
 */
export function depositStateWords(request: DepositRequestView, readOnly = false, noLink = false, cardReturns: readonly RecordedPayment[] | null = []): string {
  const attempt: DepositPaymentView | null = request.payments[0] ?? null;
  const settled = request.payments.find((payment) => payment.state === request.state) ?? attempt;
  switch (request.state) {
    case "paid":
      return `Paid${when(settled?.paidAt ?? null)}.`;
    case "partially_refunded":
      return `Paid${when(settled?.paidAt ?? null)}. ${wentBackWords(settled, request.state, request.currency, cardReturns)}`;
    case "refunded":
      return wentBackWords(settled, request.state, request.currency, cardReturns);
    case "processing":
      return `Not paid yet: a bank payment of ${formatMinorAsCurrency(settled?.amountMinor ?? request.amountMinor, request.currency)} is on its way. Stripe confirms it in a few working days, and until then it can still fail.`;
    case "mismatch":
      return `${mismatchWords(settled, formatMinorAsCurrency(request.amountMinor, request.currency), request.currency)} Check the payment in Stripe before relying on it.`;
    case "cancelled":
      return `Withdrawn${when(request.cancelledAt)}.`;
    case "requested":
      break;
  }
  if (readOnly) return "Not paid.";
  if (attempt === null) return noLink ? `Not paid yet. ${issueOneTo("pay")}` : "Waiting for the client. They have not opened the payment page.";
  switch (attempt.state) {
    case "declined":
      return `The client's last attempt was declined${attempt.failureMessage === null ? "." : `: ${attempt.failureMessage}`}`;
    case "failed":
      return `The client's bank payment failed. ${noLink ? issueOneTo("pay again") : "They can pay again from their link."}`;
    case "expired":
      return `The payment page lapsed unpaid. ${noLink ? issueOneTo("open it again") : "The client can open it again from their link."}`;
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

/** Whether there is a payment that the client reads of on their link: one by card, given back since or not, or one that
 *  the venue wrote down. Null where the venue's own could not be read and none came by card. */
export function moneyOnRecord(requests: readonly DepositRequestView[], records: ProposalPayments | null): boolean | null {
  if (requests.some((request) => request.payments.some(({ state, paidAt }) => paidAt !== null || DEPOSIT_HOLDING_STATES.includes(state)))) return true;
  return records === null ? null : records.payments.some((payment) => payment.takenBack === null);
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
 * cannot pay by card. Nothing is said to be due, or waited for, once the event is
 * off: what came and what was asked for stays. `noLink`: every link they had is
 * closed.
 */
export function depositStandingWords(request: DepositRequestView, records: ProposalPayments | null, readOnly = false, pageOpen = false, noLink = false): string {
  const byStripe = stripeState(request);
  const over = readOnly || records?.schedule?.goingAhead === false;
  const stripeWords = (): string => depositStateWords({ ...request, state: byStripe }, over, noLink, records === null ? null : records.cardReturns);
  if (records === null) return (request.state === byStripe ? null : unreadRecordWords(request.state)) ?? stripeWords();
  // Paid by card, or on its way, it is paid whole: nothing of it is still due beside what is on record.
  const byCardToo = request.payments.some((payment) => DEPOSIT_HOLDING_STATES.includes(payment.state));
  const recorded = recordedWords(request, records, request.cancelledAt === null && !over && !byCardToo, pageOpen);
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
 * Whether a request can still be withdrawn, by the API's own rule: in force,
 * and no money held on it, by an attempt or by the venue's own record. A
 * refunded or mismatched attempt does not hold the request, so the venue can
 * withdraw it and ask again.
 */
export function depositWithdrawable(request: DepositRequestView, records: ProposalPayments | null = null): boolean {
  if (records !== null && heldOn(request.id, records) > 0) return false;
  return request.cancelledAt === null && !request.payments.some((payment) => DEPOSIT_HOLDING_STATES.includes(payment.state));
}
