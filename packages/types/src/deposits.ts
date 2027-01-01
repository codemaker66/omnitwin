import { z } from "zod";
import { CurrencySchema, type Currency } from "./pricing.js";
import { MAX_MINOR_UNIT_AMOUNT } from "./proposal.js";

// ---------------------------------------------------------------------------
// Deposits (Plan 19 L5; goal 06 S6) — a deposit the venue asks for once a
// client has accepted a proposal, paid through Stripe Checkout in TEST MODE.
//
// The deposit is figured from the accepted version's own quote snapshot, the
// version the client accepted, never from a version saved since: a quote can
// not drift under a request (goal 06 pain point 4). It is an amount, or a
// percentage of that quote's total held in basis points (2,500 is 25%), so no
// floating-point rate ever touches money. Accepted price, payment status and
// a confirmed booking stay separate states: paying a deposit confirms nothing
// in the Diary.
//
// A payment's state is derived from facts Stripe has reported, each kept once
// and never walked back, so webhooks arriving in any order, or twice, reach
// the same state: a payment seen to succeed stays paid whatever failure is
// reported late, and a refund only ever grows.
// ---------------------------------------------------------------------------

export const DEPOSIT_BASES = ["amount", "percent"] as const;
export const DepositBasisSchema = z.enum(DEPOSIT_BASES);
export type DepositBasis = z.infer<typeof DepositBasisSchema>;

/** 100% in basis points. */
export const MAX_DEPOSIT_BASIS_POINTS = 10_000;

/** Stripe's smallest charge in each supported currency, in minor units. */
export const STRIPE_MINIMUM_CHARGE_MINOR: Readonly<Record<Currency, number>> = { GBP: 30 };

const AcceptedVersion = z.number().int().positive();

/** What the venue asks for, naming the accepted version the screen showed. */
export const RequestDepositSchema = z.discriminatedUnion("basis", [
  z.object({
    basis: z.literal("amount"),
    amountMinor: z.number().int().positive().max(MAX_MINOR_UNIT_AMOUNT),
    version: AcceptedVersion,
  }).strict(),
  z.object({
    basis: z.literal("percent"),
    percentBasisPoints: z.number().int().min(1).max(MAX_DEPOSIT_BASIS_POINTS),
    version: AcceptedVersion,
  }).strict(),
]);
export type RequestDeposit = z.infer<typeof RequestDepositSchema>;

/**
 * A percentage of a total in whole minor units, a half penny rounding up.
 * Exact integer arithmetic: the largest total (100,000,000) times 10,000 basis
 * points stays far inside Number.MAX_SAFE_INTEGER.
 */
export function depositFromPercent(totalMinor: number, basisPoints: number): number {
  if (!Number.isSafeInteger(totalMinor) || totalMinor < 0) throw new RangeError("total must be a non-negative integer of minor units");
  if (!Number.isInteger(basisPoints) || basisPoints < 0 || basisPoints > MAX_DEPOSIT_BASIS_POINTS) {
    throw new RangeError("basis points must be an integer from 0 to 10,000");
  }
  return Math.floor((totalMinor * basisPoints + 5_000) / 10_000);
}

export type DepositAmountRefusal =
  | "no_quote"
  | "zero_total"
  | "over_total"
  | "under_minimum";

/**
 * The amount a request comes to against the accepted quote, or why it cannot
 * be asked for: no quote to take a share of, a total of nothing, more than
 * the total, or less than Stripe will charge.
 */
export function depositAmount(
  request: { readonly basis: "amount"; readonly amountMinor: number } | { readonly basis: "percent"; readonly percentBasisPoints: number },
  quote: { readonly totalMinor: number; readonly currency: Currency } | null,
): { readonly ok: true; readonly amountMinor: number } | { readonly ok: false; readonly refusal: DepositAmountRefusal } {
  if (quote === null) return { ok: false, refusal: "no_quote" };
  if (quote.totalMinor <= 0) return { ok: false, refusal: "zero_total" };
  const amountMinor = request.basis === "amount" ? request.amountMinor : depositFromPercent(quote.totalMinor, request.percentBasisPoints);
  if (amountMinor > quote.totalMinor) return { ok: false, refusal: "over_total" };
  if (amountMinor < STRIPE_MINIMUM_CHARGE_MINOR[quote.currency]) return { ok: false, refusal: "under_minimum" };
  return { ok: true, amountMinor };
}

// ---------------------------------------------------------------------------
// A payment attempt (one Stripe Checkout Session) and its derived state
// ---------------------------------------------------------------------------

export const DEPOSIT_PAYMENT_STATES = [
  /** The checkout page is open; nothing paid yet. */
  "open",
  /** An attempt was declined; the same checkout page can be tried again. */
  "declined",
  /** Completed with a method that settles later (a bank debit). */
  "processing",
  "paid",
  "partially_refunded",
  "refunded",
  /** A bank debit that failed after completing: this attempt is over. */
  "failed",
  /** The checkout page lapsed unpaid. */
  "expired",
  /** Stripe reported a payment that is not the amount asked for. */
  "mismatch",
] as const;
export const DepositPaymentStateSchema = z.enum(DEPOSIT_PAYMENT_STATES);
export type DepositPaymentState = z.infer<typeof DepositPaymentStateSchema>;

/** What Stripe has reported about one attempt, each fact kept once. */
export interface DepositPaymentFacts {
  readonly amountMinor: number;
  readonly currency: string;
  readonly amountReceivedMinor: number | null;
  readonly currencyReceived: string | null;
  readonly amountRefundedMinor: number;
  readonly paidAt: Date | string | null;
  readonly processingAt: Date | string | null;
  readonly declinedAt: Date | string | null;
  readonly failedAt: Date | string | null;
  readonly expiredAt: Date | string | null;
}

/**
 * The state the facts add up to, whatever order they arrived in. Paid wins
 * over every failure; an amount received that is not the amount asked for, or
 * a payment reported without one, is a mismatch for the venue to look at,
 * never "paid".
 */
export function depositPaymentState(facts: DepositPaymentFacts): DepositPaymentState {
  // Reported paid without an amount: nothing to check it against, so not "paid".
  if (facts.paidAt !== null && facts.amountReceivedMinor === null) return "mismatch";
  if (facts.amountReceivedMinor !== null
    && (facts.amountReceivedMinor !== facts.amountMinor
      || (facts.currencyReceived !== null && facts.currencyReceived.toUpperCase() !== facts.currency.toUpperCase()))) {
    return "mismatch";
  }
  if (facts.paidAt !== null) {
    if (facts.amountRefundedMinor >= facts.amountMinor) return "refunded";
    if (facts.amountRefundedMinor > 0) return "partially_refunded";
    return "paid";
  }
  if (facts.failedAt !== null) return "failed";
  if (facts.processingAt !== null) return "processing";
  if (facts.expiredAt !== null) return "expired";
  if (facts.declinedAt !== null) return "declined";
  return "open";
}

/** States in which money has moved or is moving: no second attempt is opened. */
export const DEPOSIT_SETTLING_STATES: readonly DepositPaymentState[] = ["processing", "paid", "partially_refunded", "refunded", "mismatch"];

/**
 * States in which the client's money is held or on its way. A request with
 * one cannot be withdrawn, and no new request is made beside it, until it is
 * refunded in full; a full refund, or a mismatch the team has looked at, can
 * be withdrawn and asked again.
 */
export const DEPOSIT_HOLDING_STATES: readonly DepositPaymentState[] = ["processing", "paid", "partially_refunded"];

/** States in which the attempt's checkout page can still be paid. */
export const DEPOSIT_PAYABLE_STATES: readonly DepositPaymentState[] = ["open", "declined"];

/** How long a checkout page stays open at Stripe, which allows 30 minutes to 24 hours. */
export const DEPOSIT_PAGE_LIFETIME_MS = 60 * 60 * 1000;

// ---------------------------------------------------------------------------
// Views
// ---------------------------------------------------------------------------

const IsoDate = z.iso.datetime({ offset: true });

export const DepositPaymentViewSchema = z.object({
  id: z.uuid(),
  state: DepositPaymentStateSchema,
  amountMinor: z.number().int(),
  currency: CurrencySchema,
  amountReceivedMinor: z.number().int().nullable(),
  /** The currency Stripe reported, only when it is not the one asked for. */
  currencyReceived: z.string().regex(/^[A-Z]{3}$/u).optional(),
  amountRefundedMinor: z.number().int(),
  /** Stripe's own words for the last declined attempt, written for the payer. */
  failureMessage: z.string().nullable(),
  createdAt: IsoDate,
  paidAt: IsoDate.nullable(),
  /** When Stripe last told us anything about it. */
  lastEventAt: IsoDate.nullable(),
}).strict();
export type DepositPaymentView = z.infer<typeof DepositPaymentViewSchema>;

/** Where a request stands, from its attempts. */
export const DEPOSIT_REQUEST_STATES = ["requested", "processing", "paid", "partially_refunded", "refunded", "mismatch", "cancelled"] as const;
export const DepositRequestStateSchema = z.enum(DEPOSIT_REQUEST_STATES);
export type DepositRequestState = z.infer<typeof DepositRequestStateSchema>;

export function depositRequestState(
  cancelled: boolean,
  payments: readonly Pick<DepositPaymentView, "state">[],
): DepositRequestState {
  const states = payments.map((payment) => payment.state);
  for (const settled of ["mismatch", "refunded", "partially_refunded", "paid", "processing"] as const) {
    if (states.includes(settled)) return settled;
  }
  return cancelled ? "cancelled" : "requested";
}

// ---------------------------------------------------------------------------
// What keeps an accepted proposal accepted: it is not archived, nor moved
// anywhere else, while money or a signature is still due on it, so a client
// is never left holding a deposit they can no longer pay or a contract they
// can no longer sign. Once nothing is due it moves as before, and its deposit
// and contract stay on record, read only.
// ---------------------------------------------------------------------------

/** Why money is still due on the request in force. */
export const DEPOSIT_DUE_REASONS = ["unpaid", "paying", "mismatch"] as const;
export type DepositDue = (typeof DEPOSIT_DUE_REASONS)[number];

/**
 * Whether money is still due on a request, from whether it is in force and
 * where its payments stand.
 *
 * - withdrawn (`cancelledAt` set): not in force, so never due, whatever its
 *   attempts came to; a bank payment still on its way, or a payment at
 *   another amount, stays on its record and is the venue's to settle in
 *   Stripe.
 *
 * In force:
 * - requested: nothing paid, whatever its attempts did (a page open, a
 *   decline, a bank payment that failed, a page that lapsed): the client can
 *   still pay on their link. Due.
 * - processing: a bank payment Stripe has not confirmed. It can still fail,
 *   and the client would then pay again. Due until Stripe says.
 * - mismatch: Stripe reported another amount or currency than the one asked
 *   for. Due until the venue has looked at it; such a request holds no money
 *   by the API's own rule, so it can be withdrawn and never holds a proposal
 *   for ever.
 * - paid, partially_refunded: the client paid what was asked; what the venue
 *   gave back is the venue's own doing. Not due.
 * - refunded: paid, then given back in full. This request can never be paid
 *   by card again (a settled attempt refuses a second page); asking again
 *   takes a new request. Not due. While the venue holds part of the deposit
 *   by its own record, the request reads "requested" (payments.ts), and the
 *   rest is due.
 */
export function depositDue(request: { readonly state: DepositRequestState; readonly cancelledAt: string | Date | null }): DepositDue | null {
  if (request.cancelledAt !== null) return null;
  switch (request.state) {
    case "requested": return "unpaid";
    case "processing": return "paying";
    case "mismatch": return "mismatch";
    case "paid":
    case "partially_refunded":
    case "refunded":
    case "cancelled":
      return null;
  }
}

/** The API's code when an accepted proposal cannot leave accepted yet; its details say what is due. */
export const ACCEPTED_DUE_CODE = "DEPOSIT_OR_SIGNATURE_DUE";

/** What is still due on an accepted proposal: money on the request in force, a signature on the latest contract version, or both. */
export const AcceptedDueSchema = z.object({
  deposit: z.enum(DEPOSIT_DUE_REASONS).nullable(),
  contract: z.literal("unsigned").nullable(),
});
export type AcceptedDue = z.infer<typeof AcceptedDueSchema>;

/**
 * The refusal's details: what is due, and the contract version that is
 * unsigned, by its id and its number (both null when none is). When the
 * signature is all that is due, an archive that names this version back goes
 * through anyway, and its history says so (`archivedUnsignedNote`).
 */
export const AcceptedDueDetailsSchema = AcceptedDueSchema.extend({
  contractVersionId: z.uuid().nullable(),
  contractVersion: z.number().int().positive().nullable(),
});
export type AcceptedDueDetails = z.infer<typeof AcceptedDueDetailsSchema>;

/**
 * What the proposal's history records, beside who and when, for an archive
 * made with the contract unsigned. The one builder of these words: the API
 * writes them, refuses them as anyone's typed note, and the desk knows them
 * by `archivedUnsignedVersionIn`, never by a copy.
 */
export function archivedUnsignedNote(contractVersion: number): string {
  return `Archived with contract version ${String(contractVersion)} unsigned.`;
}

/** The contract version words name when they read as that record once trimmed, or null when they do not. */
export function archivedUnsignedVersionIn(text: string): number | null {
  const said = text.trim();
  const number = /\d+/u.exec(said)?.[0];
  return number !== undefined && said === archivedUnsignedNote(Number(number)) ? Number(number) : null;
}

export const DepositRequestViewSchema = z.object({
  id: z.uuid(),
  state: DepositRequestStateSchema,
  basis: DepositBasisSchema,
  percentBasisPoints: z.number().int().nullable(),
  amountMinor: z.number().int(),
  currency: CurrencySchema,
  /** The accepted version's quote total the deposit was figured from. */
  quoteTotalMinor: z.number().int(),
  proposalVersion: z.number().int().positive(),
  createdAt: IsoDate,
  cancelledAt: IsoDate.nullable(),
  payments: z.array(DepositPaymentViewSchema),
}).strict();
export type DepositRequestView = z.infer<typeof DepositRequestViewSchema>;

/** Whether deposits can be taken here, and in which Stripe mode. */
export const DEPOSIT_AVAILABILITY = ["off", "test", "live"] as const;
export const DepositAvailabilitySchema = z.enum(DEPOSIT_AVAILABILITY);
export type DepositAvailability = z.infer<typeof DepositAvailabilitySchema>;

/** The staff view: every request for the proposal, newest first. */
export const StaffDepositViewSchema = z.object({
  availability: DepositAvailabilitySchema,
  requests: z.array(DepositRequestViewSchema),
}).strict();
export type StaffDepositView = z.infer<typeof StaffDepositViewSchema>;

/** The client's view: the request in force, if any, and how it stands. */
export const ClientDepositViewSchema = z.object({
  mode: z.enum(["test", "live"]),
  /**
   * The request in force; else the latest withdrawn one that a payment
   * settled on (paid in the moment it was withdrawn, or refunded), shown read
   * only so a payment is never hidden from the person who made it.
   */
  request: DepositRequestViewSchema.nullable(),
  /** Whether the link can pay now: the proposal still accepted and the request in force. */
  payable: z.boolean(),
}).strict();
export type ClientDepositView = z.infer<typeof ClientDepositViewSchema>;

/** The client's Pay press: the request their page showed. */
export const StartDepositCheckoutSchema = z.object({ requestId: z.uuid() }).strict();
export type StartDepositCheckout = z.infer<typeof StartDepositCheckoutSchema>;

/** An amount in minor units as the venue's people read it ("£1,250.00"). */
export function formatDepositMoney(minor: number, currency: string): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency }).format(minor / 100);
}
