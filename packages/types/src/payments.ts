import { z } from "zod";
import { isCalendarDate } from "./calendar-date.js";
import {
  DEPOSIT_HOLDING_STATES,
  depositRequestState,
  type DepositPaymentView,
  type DepositRequestState,
} from "./deposits.js";
import { refuseUnstorable } from "./event-day-ops.js";
import { ClientPayToSchema } from "./pay-to.js";
import { CurrencySchema } from "./pricing.js";
import { MAX_MINOR_UNIT_AMOUNT } from "./proposal.js";
import { ClientScheduleStandingSchema, ScheduleStandingSchema, StandingPartSchema } from "./schedule.js";

// ---------------------------------------------------------------------------
// Payments the venue took itself (T-943): by bank transfer, by card over the
// phone or at the desk, in cash or by cheque, written down by a named
// colleague on the accepted proposal they are for.
//
// A record is never edited and never deleted. A mistake is put right by a
// second record that takes the first one back and says why; money returned to
// the client is a record of its own. So what a page shows always adds up from
// what was written, and nothing a client has seen vanishes.
//
// No money moves here, and nothing is sent. What the client pays through
// Stripe stays in deposits.ts, which Stripe alone writes; its test payments
// are never added to money recorded here.
// ---------------------------------------------------------------------------

export const PAYMENT_METHODS = ["bank_transfer", "card", "cash", "cheque"] as const;
export const PaymentMethodSchema = z.enum(PAYMENT_METHODS);
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;
/** How money came, in the words that every page and paper uses. */
export const PAYMENT_METHOD_WORDS: Readonly<Record<PaymentMethod, string>> = {
  bank_transfer: "by bank transfer",
  card: "by card",
  cash: "in cash",
  cheque: "by cheque",
};

/** Money in from the client, or money back to them. */
export const PAYMENT_DIRECTIONS = ["received", "given_back"] as const;
export const PaymentDirectionSchema = z.enum(PAYMENT_DIRECTIONS);
export type PaymentDirection = z.infer<typeof PaymentDirectionSchema>;

/** Why a record was taken back. */
export const PAYMENT_REVERSAL_REASONS = ["wrong_amount", "wrong_booking", "entered_twice", "did_not_clear", "other"] as const;
export const PaymentReversalReasonSchema = z.enum(PAYMENT_REVERSAL_REASONS);
export type PaymentReversalReason = z.infer<typeof PaymentReversalReasonSchema>;

export const PAYMENT_REFERENCE_MAX = 140;
export const PAYMENT_NOTE_MAX = 500;

const CARD_NUMBER_REFUSED = "This looks like a card number. Never write one here: the last four digits are enough. If it is something else, put a word between the numbers.";

/** The check digit every payment card carries. */
function passesCardCheck(digits: string): boolean {
  let sum = 0;
  for (let index = 0; index < digits.length; index += 1) {
    const digit = Number(digits[digits.length - 1 - index]);
    const counted = index % 2 === 0 ? digit : digit * 2;
    sum += counted > 9 ? counted - 9 : counted;
  }
  return sum % 10 === 0;
}

/**
 * Whether the text holds a payment card's number: 13 to 19 digits that pass
 * the card check and begin with 2 to 6 as a card's do, written together, or in
 * groups of which the first is four. In groups of which the first is longer, it
 * is 15 digits and more with no group shorter than four, for that is a day or a
 * month. Six digits with eight behind them are a sort code and its account
 * number, whatever is written after them.
 */
export function holdsCardNumber(text: string): boolean {
  for (const [run] of text.matchAll(/\d(?:[\s.\u2010-\u2015-]{0,3}\d){12,}/gu)) {
    const groups = run.split(/\D+/u);
    for (let from = 0; from < groups.length; from += 1) {
      const first = groups[from] ?? "";
      if (!/^[2-6]/u.test(first) || first.length < 4) continue;
      if (first.length === 6 && groups[from + 1]?.length === 8) continue;
      const longGroups = first.length > 4 && first.length < 13;
      let digits = "";
      for (const group of groups.slice(from)) {
        if (longGroups && group.length < 4) break;
        digits += group;
        if (digits.length > 19) break;
        if (digits.length >= (longGroups ? 15 : 13) && passesCardCheck(digits)) return true;
      }
    }
  }
  return false;
}

/** Free words on a payment: trimmed, none when empty, and never a card's number. */
function words(max: number) {
  return z.string().trim().max(max).superRefine(refuseUnstorable)
    .refine((text) => !holdsCardNumber(text), CARD_NUMBER_REFUSED)
    .nullish().transform((text) => (text === undefined || text === "" ? null : text));
}

const CalendarDateSchema = z.string().refine(isCalendarDate, "Use a real date, written YYYY-MM-DD.");
/** In small letters, as PostgreSQL gives it back, so the same press sent again in capitals is the same press. */
const IdSchema = z.uuid().transform((id) => id.toLowerCase());

/** The payment that money went back of: one the venue wrote down, or one the client made by card on their link. */
const ReturnOfSchema = z.object({ kind: z.enum(["recorded", "card"]), id: IdSchema }).strict();
export type ReturnOf = z.infer<typeof ReturnOfSchema>;

/** What is said yes to (PaymentCheck.key) where money is as much as this record's, and is other money. */
export const sameAgainKey = (paymentId: string): string => `same_again:${paymentId}`;

/** What a colleague writes down: money the venue took, or gave back. */
export const RecordPaymentSchema = z.object({
  direction: PaymentDirectionSchema,
  amountMinor: z.number().int().positive().max(MAX_MINOR_UNIT_AMOUNT),
  method: PaymentMethodSchema,
  /** The day the money moved, on the venue's own calendar. */
  paidOn: CalendarDateSchema,
  /** The deposit request it is for, as the page showed it; null for money not set against one. */
  depositRequestId: IdSchema.nullable(),
  /** Of money given back, which payment it was. A page from before this was asked does not say. */
  returnOf: ReturnOfSchema.optional(),
  /** The bank's reference, a cheque's number, the last four digits of a card. */
  reference: words(PAYMENT_REFERENCE_MAX),
  note: words(PAYMENT_NOTE_MAX),
  /** The things the page asked about and the colleague said yes to (PaymentCheck.key): each record alike has its own. */
  confirmed: z.array(z.string().max(100)).max(100).optional(),
}).strict().refine(({ direction, returnOf }) => direction === "given_back" || returnOf === undefined, { path: ["returnOf"], message: "Only money given back is of a payment" });
export type RecordPayment = z.input<typeof RecordPaymentSchema>;
export type RecordPaymentData = z.output<typeof RecordPaymentSchema>;

/** Taking a record back. */
export const ReversePaymentSchema = z.object({
  reason: PaymentReversalReasonSchema,
  note: words(PAYMENT_NOTE_MAX),
}).strict().superRefine((reversal, ctx) => {
  if (reversal.reason === "other" && reversal.note === null) {
    ctx.addIssue({ code: "custom", path: ["note"], message: "Say why this record is taken back" });
  }
});
export type ReversePayment = z.input<typeof ReversePaymentSchema>;
export type ReversePaymentData = z.output<typeof ReversePaymentSchema>;

/** Said afterwards of money given back: which payment it was. */
export const SayWhichPaymentSchema = z.object({ returnOf: ReturnOfSchema }).strict();
export type SayWhichPayment = z.infer<typeof SayWhichPaymentSchema>;

// ---------------------------------------------------------------------------
// What the records add up to
// ---------------------------------------------------------------------------

/** One record as the sums read it. Taken back, it counts for nothing. */
export interface PaymentMovement {
  readonly direction: PaymentDirection;
  readonly amountMinor: number;
  readonly takenBack: boolean;
}

export interface PaymentTotals {
  readonly receivedMinor: number;
  readonly givenBackMinor: number;
  /** What the venue holds: received, less given back. */
  readonly heldMinor: number;
}

export function paymentTotals(movements: readonly PaymentMovement[]): PaymentTotals {
  let receivedMinor = 0;
  let givenBackMinor = 0;
  for (const movement of movements) {
    if (movement.takenBack) continue;
    if (movement.direction === "received") receivedMinor += movement.amountMinor;
    else givenBackMinor += movement.amountMinor;
  }
  return { receivedMinor, givenBackMinor, heldMinor: receivedMinor - givenBackMinor };
}

/**
 * Where the records alone put a deposit of this amount: null while they have
 * never come to it. The movements are those set against the request, in the
 * order they were recorded: what counts is whether the whole deposit was ever
 * held at one time, so an instalment given back is not a deposit refunded.
 */
export function depositByRecords(
  amountMinor: number,
  movements: readonly PaymentMovement[],
): "paid" | "partially_refunded" | "refunded" | null {
  let held = 0;
  let reached = false;
  for (const movement of movements) {
    if (movement.takenBack) continue;
    held += movement.direction === "received" ? movement.amountMinor : -movement.amountMinor;
    if (held >= amountMinor) reached = true;
  }
  if (!reached) return null;
  return held >= amountMinor ? "paid" : held > 0 ? "partially_refunded" : "refunded";
}

/** Of two ways a deposit was paid, the one that says most of what the venue holds. */
const HOLDS_MOST = ["paid", "partially_refunded", "processing", "refunded"] as const satisfies readonly DepositRequestState[];

/**
 * Where a request stands from both: Stripe's attempts and the venue's own
 * records. A payment Stripe reports at another amount is still for the venue
 * to look at, whatever was recorded beside it. A card payment given back in
 * full leaves what the venue holds itself: while that is a part, the rest is
 * still asked for, as it is of a deposit nobody ever paid by card.
 */
export function depositStandsAt(
  request: { readonly cancelled: boolean; readonly amountMinor: number },
  attempts: readonly Pick<DepositPaymentView, "state">[],
  movements: readonly PaymentMovement[],
): DepositRequestState {
  const byStripe = depositRequestState(request.cancelled, attempts);
  const byRecords = depositByRecords(request.amountMinor, movements);
  if (byRecords === null && byStripe === "refunded" && !request.cancelled && paymentTotals(movements).heldMinor > 0) return "requested";
  if (byRecords === null || byStripe === "mismatch") return byStripe;
  return HOLDS_MOST.find((state) => state === byStripe || state === byRecords) ?? byRecords;
}

/**
 * Whether more is held for a deposit than it asked for, some of it by card and
 * some by the venue itself, so that one of the two may have to go back. What
 * Stripe has given back already no longer counts, and a payment on its way
 * counts whole.
 */
export function depositHeldTwice(
  amountMinor: number,
  attempts: readonly Pick<DepositPaymentView, "state" | "amountMinor" | "amountRefundedMinor">[],
  movements: readonly PaymentMovement[],
): boolean {
  const byCard = attempts.filter(({ state }) => DEPOSIT_HOLDING_STATES.includes(state))
    .reduce((sum, attempt) => sum + attempt.amountMinor - attempt.amountRefundedMinor, 0);
  const { heldMinor } = paymentTotals(movements);
  return byCard > 0 && heldMinor > 0 && byCard + heldMinor > amountMinor;
}

/**
 * Whether the client's card page stays shut for a request: while the venue
 * holds money it recorded against it, or once such money met it and went back.
 */
export function recordsShutCardPage(amountMinor: number, movements: readonly PaymentMovement[]): boolean {
  return paymentTotals(movements).heldMinor > 0 || depositByRecords(amountMinor, movements) !== null;
}

// ---------------------------------------------------------------------------
// Asked once before a record is made
// ---------------------------------------------------------------------------

/** The API's code when it asks before it records; its details are PaymentChecks. */
export const PAYMENT_CHECK_CODE = "PAYMENT_CHECK";

/** The most records of the same money that one question names. */
export const SAME_AGAIN_NAMED = 5;

/**
 * Something that is usually a slip, and sometimes true. Nothing is recorded
 * until the same press names each `key` back, so a yes to one thing is never
 * a yes to another that came up since.
 */
export const PaymentCheckSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("over_total"),
    key: z.string(),
    acceptedTotalMinor: z.number().int(),
    /** What the venue would then hold. */
    heldMinor: z.number().int(),
    currency: CurrencySchema,
  }),
  /** One record this money may be already. Each has a key of its own, so a yes counts only for those that were named. */
  z.object({
    kind: z.literal("same_again"),
    key: z.string(),
    paidOn: z.string(),
    method: PaymentMethodSchema,
    /** As it was written down; null where it has none, or it was removed with a person's details. */
    reference: z.string().nullable(),
    /** Whether it is the reference now being written down; null where one of the two has none to compare. */
    sameReference: z.boolean().nullable(),
    recordedBy: z.string(),
  }),
  /** Money for something else, of exactly the amount that the deposit in force still wants. */
  z.object({
    kind: z.literal("deposit_still_due"),
    key: z.string(),
    depositMinor: z.number().int(),
    dueMinor: z.number().int(),
    currency: CurrencySchema,
  }),
  /** Money not written against a card request, of exactly what is held by card on one, or is on its way there: it can be that payment, seen on the bank's statement. */
  z.object({
    kind: z.literal("paid_by_card"),
    key: z.string(),
    /** What the client paid there, and what of it has not been given back. */
    paidMinor: z.number().int(),
    heldMinor: z.number().int(),
    /** The day they paid, on the venue's calendar. */
    paidOn: z.string(),
    currency: CurrencySchema,
    /** Stripe has not confirmed it: the money has not come yet, and may not. Absent once it has. */
    onItsWay: z.literal(true).optional(),
  }),
  /** Money sent back of a card payment, of which the card company has given some back itself: it can be that, seen on a statement. */
  z.object({ kind: z.literal("refunded_by_card"), key: z.string(), refundedMinor: z.number().int(), refundedOn: z.string(), currency: CurrencySchema }),
  z.object({ kind: z.literal("long_ago"), key: z.string(), paidOn: z.string() }),
]);
export type PaymentCheck = z.infer<typeof PaymentCheckSchema>;
export const PaymentChecksSchema = z.object({
  checks: z.array(PaymentCheckSchema).min(1),
  /** How many records alike there are beside those named here; absent for none. They are asked about once these have their yes. */
  moreAlike: z.number().int().positive().optional(),
});
export type PaymentChecks = z.infer<typeof PaymentChecksSchema>;

// ---------------------------------------------------------------------------
// Views. Read leniently, as an answer must be: a field a later release adds
// is dropped, not refused.
// ---------------------------------------------------------------------------

const PaymentNamedSchema = z.object({
  kind: z.enum(["recorded", "card"]),
  id: z.uuid(),
  amountMinor: z.number().int(),
  method: PaymentMethodSchema,
  /** On the venue's own calendar. */
  paidOn: z.string(),
});
export type PaymentNamed = z.infer<typeof PaymentNamedSchema>;

/** A payment that money can still go back of, and how much. */
export const ReturnablePaymentSchema = PaymentNamedSchema.extend({ leftMinor: z.number().int(), depositRequestId: z.uuid().nullable() });
export type ReturnablePayment = z.infer<typeof ReturnablePaymentSchema>;

export const RecordedPaymentSchema = z.object({
  id: z.uuid(),
  direction: PaymentDirectionSchema,
  amountMinor: z.number().int(),
  currency: CurrencySchema,
  method: PaymentMethodSchema,
  paidOn: z.string(),
  depositRequestId: z.uuid().nullable(),
  reference: z.string().nullable(),
  note: z.string().nullable(),
  /** The words were taken out when a person's details were erased; the money stays on record. */
  wordsRemoved: z.boolean(),
  /** The colleague's name, or FORMER_COLLEAGUE. */
  recordedBy: z.string(),
  recordedAt: z.iso.datetime({ offset: true }),
  takenBack: z.object({
    reason: PaymentReversalReasonSchema,
    note: z.string().nullable(),
    wordsRemoved: z.boolean(),
    by: z.string(),
    at: z.iso.datetime({ offset: true }),
  }).nullable(),
  /** Of money given back, the payment that it was. Absent where nobody has said. */
  returnOf: PaymentNamedSchema.optional(),
  /** There while nobody has said and it can have been more than one: those it can have been whole. None means that it was of several. */
  couldBe: z.array(ReturnablePaymentSchema).optional(),
});
export type RecordedPayment = z.infer<typeof RecordedPaymentSchema>;

/**
 * A payment whose invoice can be read, worked out (proposal-invoices.ts): the first is 1. Without a name it is the whole of a
 * booking that agrees no payments.
 */
export const InvoiceForSchema = z.object({ part: z.number().int().positive(), name: z.string().nullable(), amountMinor: z.number().int().positive() });
export type InvoiceFor = z.infer<typeof InvoiceForSchema>;

/** The team's view of one proposal's records, the newest money first. */
export const ProposalPaymentsSchema = z.object({
  /** Today on the venue's own calendar: the last day a payment can be dated. */
  today: z.string(),
  /** Whether money in can be recorded: the proposal was accepted. */
  open: z.boolean(),
  /** The accepted quote's total; null where it has none. */
  acceptedTotalMinor: z.number().int().nullable(),
  currency: CurrencySchema,
  receivedMinor: z.number().int(),
  givenBackMinor: z.number().int(),
  heldMinor: z.number().int(),
  payments: z.array(RecordedPaymentSchema),
  /**
   * Money the venue gave back itself of what the client paid by card. It is in none of the sums above, which are of money that
   * the venue took itself: it counts where the card payment does. So it stands apart, and a page that does not know it still
   * adds up. Absent where there is none.
   */
  cardReturns: z.array(RecordedPaymentSchema).optional(),
  /** What money can still go back of, the newest first. Absent from an older API, which takes no answer to which payment it was. */
  returnable: z.array(ReturnablePaymentSchema).optional(),
  /** The payments that the accepted version agrees, beside all that is held. Absent where it agrees none, and from an older API. */
  schedule: ScheduleStandingSchema.optional(),
  /**
   * The invoices that the accepted version can have; none of one without a price. Absent while nothing is accepted, where the
   * version cannot be read or is not in pounds, and from an older API: then there is none to be read here.
   */
  invoices: z.array(InvoiceForSchema).optional(),
});
export type ProposalPayments = z.infer<typeof ProposalPaymentsSchema>;

/**
 * Where an accepted proposal's deposit stands, as its row on the Proposals
 * desk says it: the state of the request that speaks for it, or "not_asked"
 * where the venue never asked for one here. `heldMinor` is what the venue has
 * on record against that request (all it has from this client where there is
 * none). `toCome`: money is still due on it, or, never asked for, none is on
 * record yet. A row has none of this where there is nothing to take a deposit
 * from: the accepted version has no quote, nothing was asked for and no money
 * is held.
 *
 * Where the accepted version agrees payments, the first of them is the deposit
 * and the measure, however it comes in: its amount, and what is held of it.
 */
export const DeskDepositSchema = z.object({
  state: z.string(),
  amountMinor: z.number().int().nullable(),
  heldMinor: z.number().int(),
  currency: z.string(),
  toCome: z.boolean(),
  /** Payments are agreed, and none before the event: there is no deposit. Absent otherwise. */
  noneAgreed: z.boolean().optional(),
  /** The first agreed payment as the panel has it, and the venue's day it was worked out for: when the deposit is due is read from it.
   *  Absent where no deposit was agreed, and from an API before it said so. */
  first: StandingPartSchema.extend({ today: z.string() }).optional(),
  /** What is due of the agreed payments beside the deposit (dueNow in schedule.ts), and the venue's day it was worked out for. Absent where nothing is. */
  dueSince: z.object({ minor: z.number().int(), day: z.string().nullable(), sinceMinor: z.number().int(), today: z.string() }).optional(),
  /** A bank payment of the client's that is on its way while the agreed deposit is there already. Before that it is the row's `state`. Absent where there is none. */
  onItsWayMinor: z.number().int().optional(),
});
export type DeskDeposit = z.infer<typeof DeskDepositSchema>;

/**
 * What became of the client's open card page once money was recorded against
 * their deposit: there was none; it was closed; Stripe says it had been paid;
 * or it could not be closed and may still take a payment.
 */
export const CARD_PAGE_AFTER = ["none", "closed", "paid", "open"] as const;
export const PaymentWrittenSchema = z.object({
  payment: RecordedPaymentSchema,
  cardPage: z.enum(CARD_PAGE_AFTER),
  /** All of them as they stand with it, so that the page moves in one step. Absent from an older API. */
  payments: ProposalPaymentsSchema.optional(),
  /** Where the agreed payments stand with it, for a page that does not read `payments`. Absent as in ProposalPayments. */
  schedule: ScheduleStandingSchema.optional(),
});
export type PaymentWritten = z.infer<typeof PaymentWrittenSchema>;

/** What the client's link shows of a record: never who wrote it, its reference, its note or why it was taken back. */
export const ClientPaymentSchema = z.object({
  direction: PaymentDirectionSchema,
  amountMinor: z.number().int(),
  currency: CurrencySchema,
  method: PaymentMethodSchema,
  paidOn: z.string(),
  /** The deposit it was set against, as the link shows that deposit; null for other money. */
  depositRequestId: z.uuid().nullable(),
  /** The day the venue took the record back, on its own calendar; null while it stands. */
  correctedOn: z.string().nullable(),
});
export type ClientPayment = z.infer<typeof ClientPaymentSchema>;

export const ClientPaymentsSchema = z.object({
  currency: CurrencySchema,
  receivedMinor: z.number().int(),
  givenBackMinor: z.number().int(),
  payments: z.array(ClientPaymentSchema),
  /** Money the venue gave back itself of what they paid by card, in none of the sums above, as in ProposalPayments. */
  cardReturns: z.array(ClientPaymentSchema).optional(),
  /** What they agreed to pay, and what has come of it. Absent where they agreed no payments, and from an older API. */
  schedule: ClientScheduleStandingSchema.optional(),
  /** Where to pay it by bank transfer. Absent unless the venue has said and something is still to pay, and from an older API. */
  payTo: ClientPayToSchema.optional(),
  /** The day since when those details have been there, on the venue's own calendar. There with them, but not from an older API. */
  payToSince: z.string().optional(),
});
export type ClientPayments = z.infer<typeof ClientPaymentsSchema>;
