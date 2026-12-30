import type { ClientPayment, ClientPayments, DepositRequestView, DeskDeposit, PaymentChecks, PaymentWritten, ProposalPayments, RecordedPayment, ScheduleStanding } from "@omnitwin/types";
import type { DeskProposal, StaffProposalVersion } from "../src/api/proposals.js";
import { AROUND_THE_DAY, ONE_PAYMENT, PRICE, THREE_PAYMENTS, THREE_UNDATED, standing } from "../src/test/agreed-payments.js";

// What the API answers in the look at the agreed payments (look-standing.spec.ts), and the words that have to be read beside it.
// Every name and figure is made up. Where a payment stands is worked out by the shared types, as the API does it; the words and the
// row's deposit are written out by hand. No browser in here, so that all of it can be read by the shared schemas first.
export const VENUE_ID = "00000000-0000-4000-8000-000000009701";
export const STAFF_ID = "00000000-0000-4000-8000-000000009791";
export const WEDDING = "00000000-0000-4000-8000-000000009711";
type Due = NonNullable<DeskDeposit["dueSince"]>;
/** Noon in Glasgow on Tuesday 20 April 2027: the second payment's day, 6 April, is two weeks past. */
export const NOW = "2027-04-20T11:00:00.000Z";

export interface State {
  readonly name: string;
  /** `today` is the day it was read for; `at`, what the clock says where the page is looked at. */
  readonly told: NonNullable<Parameters<typeof standing>[0]>;
  readonly at?: string;
  readonly request?: DepositRequestView;
  /** What is held was written down against the request. */
  readonly againstIt?: true;
  readonly staff: { readonly list: readonly string[]; readonly notes: readonly string[]; readonly deposit?: string };
  /** The row's deposit as the desk's list gives it (its first payment is the panel's), and what the row then says, piece by piece. */
  readonly row: { readonly deposit: Omit<DeskDeposit, "currency" | "dueSince" | "first"> & { readonly dueSince?: Omit<Due, "today"> }; readonly says: readonly string[] };
  readonly client: { readonly list: readonly string[]; readonly says: readonly string[] };
}

const ASKED: DepositRequestView = {
  id: "8c6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "requested", basis: "amount", percentBasisPoints: null, amountMinor: 100_000, currency: "GBP",
  quoteTotalMinor: 1_288_980, proposalVersion: 2, createdAt: "2027-03-04T10:00:00.000Z", cancelledAt: null, payments: [],
};
const ASKED_IN_FULL: DepositRequestView = { ...ASKED, amountMinor: 322_245 };
const PROCESSING: DepositRequestView = { ...ASKED, state: "processing", amountMinor: 322_245, payments: [{
  id: "2a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", state: "processing", amountMinor: 322_245, currency: "GBP", amountReceivedMinor: null, amountRefundedMinor: 0,
  failureMessage: null, createdAt: "2027-04-19T11:00:00.000Z", paidAt: null, lastEventAt: null,
}] };

const DEPOSIT_DUE = "Deposit · £3,222.45 £3,222.45 due since 3 March 2027, when it was accepted";
const DEPOSIT_PAID = "Deposit · £3,222.45 paid";
const SECOND_DUE = "Second payment · £6,444.90 £6,444.90 due since 6 April 2027";
const SECOND_PART = "Second payment · £6,444.90 £4,667.35 due since 6 April 2027, £1,777.55 on record";
const BALANCE_LATER = "Balance · £3,222.45 by 22 May 2027";
const THEIR_DEPOSIT = "Deposit · £3,222.45 due on acceptance (3 March 2027)";
const THEIR_DEPOSIT_IN = "Deposit · £3,222.45 received";
const THEIR_SECOND = "Second payment · £6,444.90 due since 6 April 2027";
const THEIR_SECOND_PART = "Second payment · £6,444.90 £1,777.55 received, £4,667.35 due since 6 April 2027";
const THEIR_BALANCE = "Balance · £3,222.45 due by 22 May 2027";
const ALL_PAID = [DEPOSIT_PAID, "Second payment · £6,444.90 paid", "Balance · £3,222.45 paid"];
const ALL_IN = [THEIR_DEPOSIT_IN, "Second payment · £6,444.90 received", "Balance · £3,222.45 received"];
const NOTHING = "Nothing of £12,889.80 is on record.", ONE = "£3,222.45 of £12,889.80 is on record.", SOME = "£5,000.00 of £12,889.80 is on record.";
const NEXT_TWO = "Next: £9,667.35, for the two payments that are due.";
const paid = { state: "paid", amountMinor: 322_245, heldMinor: 322_245, toCome: false } as const;
const toCome = { state: "requested", amountMinor: 322_245, heldMinor: 0, toCome: true } as const;
const since = (minor: number, day: string | null, sinceMinor = minor): Omit<Due, "today"> => ({ minor, day, sinceMinor });

const NOTHING_HELD: State = { name: "a-nothing", told: {},
  staff: { list: [DEPOSIT_DUE, SECOND_DUE, BALANCE_LATER], notes: [NOTHING], deposit: "£3,222.45 was agreed as the deposit." },
  row: { deposit: { ...toCome, dueSince: since(644_490, "2027-04-06") }, says: ["£3,222.45 deposit due since 3 March", "£6,444.90 due since 6 April"] },
  client: { list: [THEIR_DEPOSIT, THEIR_SECOND, THEIR_BALANCE], says: [NEXT_TWO, "Ask the venue team how to pay."] } };
const FIRST_PART: State = { name: "b-first-part", told: { heldMinor: 322_245 },
  staff: { list: [DEPOSIT_PAID, SECOND_DUE, BALANCE_LATER], notes: [ONE], deposit: "No card request was made. £3,222.45 is on record for the agreed deposit." },
  row: { deposit: { ...paid, dueSince: since(644_490, "2027-04-06") }, says: ["£3,222.45 deposit paid", "£6,444.90 due since 6 April"] },
  client: { list: [THEIR_DEPOSIT_IN, THEIR_SECOND, THEIR_BALANCE], says: ["Next: £6,444.90, due since 6 April 2027."] } };
const FIVE_THOUSAND: State = { name: "c-five-thousand", told: { heldMinor: 500_000 },
  staff: { list: [DEPOSIT_PAID, SECOND_PART, BALANCE_LATER], notes: [SOME] },
  row: { deposit: { ...paid, dueSince: since(466_735, "2027-04-06") }, says: ["£3,222.45 deposit paid", "£4,667.35 due since 6 April"] },
  client: { list: [THEIR_DEPOSIT_IN, THEIR_SECOND_PART, THEIR_BALANCE], says: ["Next: £4,667.35, due since 6 April 2027."] } };
/** A payment due only after the event: no deposit was agreed. */
const AFTER_THE_EVENT: State = {
  name: "p-after-the-event",
  told: { depositFirst: false, schedule: { parts: AROUND_THE_DAY.parts.slice(2).map((part) => ({ ...part, share: { of: "rest" }, amountMinor: PRICE.totalMinor })) } },
  staff: { list: ["Payment in full · £12,889.80 by 19 June 2027"], notes: [NOTHING] },
  row: { deposit: { state: "not_asked", amountMinor: null, heldMinor: 0, toCome: false, noneAgreed: true }, says: ["no deposit agreed"] },
  client: { list: ["Payment in full · £12,889.80 due by 19 June 2027"], says: ["Next: £12,889.80 by 19 June 2027."] },
};
/** The most words that a row's money comes to: a part of the deposit, and more due than since one day. */
const LONGEST: State = { name: "x-longest-row", told: { heldMinor: 100_050, today: "2027-05-24" }, at: "2027-05-24T11:00:00.000Z",
  staff: { list: ["Deposit · £3,222.45 £2,221.95 due since 3 March 2027, when it was accepted, £1,000.50 on record", SECOND_DUE, "Balance · £3,222.45 £3,222.45 due since 22 May 2027"],
    notes: ["£1,000.50 of £12,889.80 is on record."] },
  row: { deposit: { ...toCome, heldMinor: 100_050, dueSince: since(966_735, "2027-04-06", 644_490) },
    says: ["£1,000.50 of £3,222.45 deposit received, £2,221.95 due since 3 March", "£9,667.35 due, £6,444.90 of it since 6 April"] },
  client: { list: ["Deposit · £3,222.45 £1,000.50 received, £2,221.95 due on acceptance (3 March 2027)", THEIR_SECOND, "Balance · £3,222.45 due since 22 May 2027"],
    says: ["Next: £11,889.30, for the three payments that are due."] } };
/** Their bank payment for the deposit, on its way: nothing of it is counted. */
const ON_ITS_WAY: State = { name: "m-bank-payment-on-its-way", told: {}, request: PROCESSING,
  staff: { list: [DEPOSIT_DUE, SECOND_DUE, BALANCE_LATER], notes: [NOTHING, "A bank payment of £3,222.45 is on its way. It is not counted here yet."] },
  row: { deposit: { ...toCome, state: "processing", dueSince: since(644_490, "2027-04-06") }, says: ["£3,222.45 bank payment on its way", "£6,444.90 due since 6 April"] },
  client: { list: [THEIR_DEPOSIT, THEIR_SECOND, THEIR_BALANCE], says: [NEXT_TWO, "Where your payment stands is said below."] } };
/** Called off with a part of the deposit there, written down against the request for it. */
const OFF_WITH_A_PART: State = { name: "k2-event-off-with-a-part", told: { goingAhead: false, heldMinor: 100_000 }, request: ASKED_IN_FULL, againstIt: true,
  staff: { list: ["Deposit · £3,222.45 £1,000.00 on record", "Second payment · £6,444.90 none of it on record", "Balance · £3,222.45 none of it on record"],
    notes: ["This event is not going ahead, so nothing more is counted as due. £1,000.00 is on record."] },
  row: { deposit: { ...toCome, heldMinor: 100_000, toCome: false }, says: ["£1,000 of £3,222.45 deposit received"] },
  client: { list: [], says: ["so nothing more is asked for here. £1,000.00 from you is on record: ask the venue what becomes of it."] } };
/** One payment, all of it, 37 days before the event: 29 April. */
const inFull = (name: string, today: string, held: number, list: string, row: string, client: string, next: string): State => ({
  name, told: { schedule: ONE_PAYMENT, today, ...(held === 0 ? {} : { heldMinor: held }) }, at: `${today}T11:00:00.000Z`,
  staff: { list: [`Payment in full · £12,889.80 ${list}`], notes: [held === 0 ? NOTHING : "£1,000.00 of £12,889.80 is on record."] },
  row: { deposit: { ...toCome, amountMinor: 1_288_980, heldMinor: held }, says: [row] },
  client: { list: [`Payment in full · £12,889.80 ${client}`], says: [next] },
});
/** A half by 31 March, and the rest after it: the row on a day before the first of them. */
const HALF_BY_MARCH: State = { name: "o4-half-before-its-day", told: { schedule: AROUND_THE_DAY, today: "2027-03-20" }, at: "2027-03-20T12:00:00.000Z",
  staff: { list: ["First payment · £6,444.90 by 31 March 2027", "Second payment · £3,222.45 by 5 June 2027", "Balance · £3,222.45 by 19 June 2027"], notes: [NOTHING] },
  row: { deposit: { ...toCome, amountMinor: 644_490 }, says: ["£6,444.90 deposit by 31 March"] },
  client: { list: ["First payment · £6,444.90 due by 31 March 2027", "Second payment · £3,222.45 due by 5 June 2027", "Balance · £3,222.45 due by 19 June 2027"], says: ["Next: £6,444.90 by 31 March 2027."] } };
export const NAMED = { NOTHING_HELD, FIRST_PART, FIVE_THOUSAND, AFTER_THE_EVENT, LONGEST, ON_ITS_WAY, OFF_WITH_A_PART };

export const STATES: readonly State[] = [
  NOTHING_HELD, FIRST_PART, FIVE_THOUSAND,
  { name: "d-more-has-come-due", told: { heldMinor: 500_000, today: "2027-05-24" }, at: "2027-05-24T11:00:00.000Z",
    staff: { list: [DEPOSIT_PAID, SECOND_PART, "Balance · £3,222.45 £3,222.45 due since 22 May 2027"], notes: [SOME] },
    row: { deposit: { ...paid, dueSince: since(788_980, "2027-04-06", 466_735) }, says: ["£3,222.45 deposit paid", "£7,889.80 due, £4,667.35 of it since 6 April"] },
    client: { list: [THEIR_DEPOSIT_IN, THEIR_SECOND_PART, "Balance · £3,222.45 due since 22 May 2027"], says: ["Next: £7,889.80, for the two payments that are due."] } },
  { name: "e-all", told: { heldMinor: 1_288_980 },
    staff: { list: ALL_PAID, notes: ["The venue has all of it on record."] },
    row: { deposit: paid, says: ["£3,222.45 deposit paid"] },
    client: { list: ALL_IN, says: ["The venue has all of it on record."] } },
  { name: "f-more-than-all", told: { heldMinor: 1_300_000 },
    staff: { list: ALL_PAID, notes: ["The venue has all of it on record.", "£110.20 more than was agreed is on record."] },
    row: { deposit: paid, says: ["£3,222.45 deposit paid"] },
    client: { list: ALL_IN, says: ["The venue has all of it on record. £110.20 more than was agreed is on record: ask the venue about it."] } },
  { name: "g-accepted-without-a-day", told: { schedule: THREE_UNDATED, agreedForDay: null, heldMinor: 500_000 },
    staff: { list: [DEPOSIT_PAID, "Second payment · £6,444.90 £4,667.35 due now, 60 days before the event, £1,777.55 on record", BALANCE_LATER], notes: [SOME] },
    row: { deposit: { ...paid, dueSince: since(466_735, null, 0) }, says: ["£3,222.45 deposit paid", "£4,667.35 due"] },
    client: { list: [THEIR_DEPOSIT_IN, "Second payment · £6,444.90 £1,777.55 received, £4,667.35 due now, 60 days before your event", THEIR_BALANCE],
      says: ["Next: £4,667.35, due now, 60 days before your event."] } },
  { name: "h-still-without-a-day", told: { schedule: THREE_UNDATED, agreedForDay: null, eventDay: null, heldMinor: 322_245 },
    staff: { list: [DEPOSIT_PAID, "Second payment · £6,444.90 60 days before the event", "Balance · £3,222.45 14 days before the event"], notes: [ONE] },
    row: { deposit: paid, says: ["£3,222.45 deposit paid"] },
    client: { list: [THEIR_DEPOSIT_IN, "Second payment · £6,444.90 due 60 days before your event", "Balance · £3,222.45 due 14 days before your event"],
      says: ["Next: £6,444.90, due 60 days before your event."] } },
  { name: "i-event-moved", told: { eventDay: "2027-09-11", heldMinor: 322_245 },
    staff: { list: [DEPOSIT_PAID, SECOND_DUE, BALANCE_LATER], notes: [ONE, "The event is on 11 September 2027 now. These days were agreed for 5 June 2027 and stay as they are."] },
    row: { deposit: { ...paid, dueSince: since(644_490, "2027-04-06") }, says: ["£3,222.45 deposit paid", "£6,444.90 due since 6 April"] },
    client: { list: [THEIR_DEPOSIT_IN, THEIR_SECOND, THEIR_BALANCE], says: ["Next: £6,444.90, due since 6 April 2027."] } },
  { name: "j-event-off", told: { goingAhead: false }, request: ASKED,
    staff: { list: ["Deposit · £3,222.45 none of it on record", "Second payment · £6,444.90 none of it on record", "Balance · £3,222.45 none of it on record"],
      notes: ["This event is not going ahead, so nothing more is counted as due. Nothing is on record."] },
    row: { deposit: { state: "not_asked", amountMinor: null, heldMinor: 0, toCome: false }, says: ["no deposit held"] },
    client: { list: [], says: ["The venue has this event down as not going ahead, so nothing more is asked for here."] } },
  { name: "k-event-off-with-money", told: { goingAhead: false, heldMinor: 500_000 },
    staff: { list: [DEPOSIT_PAID, "Second payment · £6,444.90 £1,777.55 on record", "Balance · £3,222.45 none of it on record"],
      notes: ["This event is not going ahead, so nothing more is counted as due. £5,000.00 is on record."] },
    row: { deposit: paid, says: ["£3,222.45 deposit paid"] },
    client: { list: [], says: ["so nothing more is asked for here. £5,000.00 from you is on record: ask the venue what becomes of it."] } },
  { name: "l-request-for-another-sum", told: {}, request: ASKED,
    staff: { list: [DEPOSIT_DUE, SECOND_DUE, BALANCE_LATER], notes: [NOTHING], deposit: "£3,222.45 was agreed as the deposit. This request is for £1,000.00." },
    row: { deposit: { ...toCome, dueSince: since(644_490, "2027-04-06") }, says: ["£3,222.45 deposit due since 3 March", "£6,444.90 due since 6 April"] },
    client: { list: [THEIR_DEPOSIT, THEIR_SECOND, THEIR_BALANCE], says: [NEXT_TWO, "You can pay £1,000.00 of it by card below."] } },
  ON_ITS_WAY,
  // Read on the evening before the second payment's day, and looked at on that day; and read on that day, and looked at on the next.
  { name: "s-read-the-day-before", told: { heldMinor: 322_245, today: "2027-04-05" }, at: "2027-04-06T11:00:00.000Z",
    staff: { list: [DEPOSIT_PAID, "Second payment · £6,444.90 by 6 April 2027", BALANCE_LATER], notes: [ONE] },
    row: { deposit: paid, says: ["£3,222.45 deposit paid"] },
    client: { list: [THEIR_DEPOSIT_IN, "Second payment · £6,444.90 due by 6 April 2027", THEIR_BALANCE], says: ["Next: £6,444.90 by 6 April 2027."] } },
  { name: "t-read-on-the-day-itself", told: { heldMinor: 322_245, today: "2027-04-06" }, at: "2027-04-07T11:00:00.000Z",
    staff: { list: [DEPOSIT_PAID, "Second payment · £6,444.90 £6,444.90 due today, 6 April 2027", BALANCE_LATER], notes: [ONE] },
    row: { deposit: { ...paid, dueSince: since(644_490, "2027-04-06") }, says: ["£3,222.45 deposit paid", "£6,444.90 due today"] },
    client: { list: [THEIR_DEPOSIT_IN, "Second payment · £6,444.90 due today, 6 April 2027", THEIR_BALANCE], says: ["Next: £6,444.90, due today, 6 April 2027."] } },
  // A card request for more than is left, and one for the deposit that has come by transfer.
  { name: "u-request-for-more-than-is-left", told: { heldMinor: 100_000, today: "2027-03-20" }, at: "2027-03-20T12:00:00.000Z", request: ASKED_IN_FULL,
    staff: { list: ["Deposit · £3,222.45 £2,222.45 due since 3 March 2027, when it was accepted, £1,000.00 on record", "Second payment · £6,444.90 by 6 April 2027", BALANCE_LATER],
      notes: ["£1,000.00 of £12,889.80 is on record."] },
    row: { deposit: { ...toCome, heldMinor: 100_000 }, says: ["£1,000 of £3,222.45 deposit received, £2,222.45 due since 3 March"] },
    client: { list: ["Deposit · £3,222.45 £1,000.00 received, £2,222.45 due on acceptance (3 March 2027)", "Second payment · £6,444.90 due by 6 April 2027", THEIR_BALANCE],
      says: ["Next: £2,222.45, due on acceptance (3 March 2027).", "The card request below is for £3,222.45. Ask the venue team before you pay more than £2,222.45."] } },
  { name: "v-deposit-there-and-asked-for", told: { heldMinor: 322_245 }, request: ASKED_IN_FULL,
    staff: { list: [DEPOSIT_PAID, SECOND_DUE, BALANCE_LATER], notes: [ONE], deposit: "The agreed deposit of £3,222.45 is on record already, and this request still stands." },
    row: { deposit: { ...paid, dueSince: since(644_490, "2027-04-06") }, says: ["£3,222.45 deposit paid", "£6,444.90 due since 6 April"] },
    client: { list: [THEIR_DEPOSIT_IN, THEIR_SECOND, THEIR_BALANCE],
      says: ["Next: £6,444.90, due since 6 April 2027.", "The card request below is for the deposit, which the venue has on record. Ask the venue team before you pay it."] } },
  LONGEST, OFF_WITH_A_PART, HALF_BY_MARCH,
  inFull("o1-in-full-before-its-day", "2027-04-20", 0, "by 29 April 2027", "£12,889.80 payment in full by 29 April", "due by 29 April 2027", "Next: £12,889.80 by 29 April 2027."),
  inFull("o2-in-full-on-its-day", "2027-04-29", 0, "£12,889.80 due today, 29 April 2027", "£12,889.80 payment in full due today", "due today, 29 April 2027", "Next: £12,889.80, due today, 29 April 2027."),
  inFull("o3-in-full-after-its-day", "2027-05-02", 100_000, "£11,889.80 due since 29 April 2027, £1,000.00 on record", "£1,000 of £12,889.80 payment in full received, £11,889.80 due since 29 April",
    "£1,000.00 received, £11,889.80 due since 29 April 2027", "Next: £11,889.80, due since 29 April 2027."),
  // Given by phone on 1 April, written down on the 10th: the second payment's day, 6 April, had passed by then.
  { name: "n-written-down-later", told: { recordedOn: "2027-04-10", recordedByVenue: true, heldMinor: 322_245 },
    staff: { list: [DEPOSIT_PAID, "Second payment · £6,444.90 £6,444.90 due since 10 April 2027, when the acceptance was recorded", BALANCE_LATER], notes: [ONE] },
    row: { deposit: { ...paid, dueSince: since(644_490, "2027-04-10") }, says: ["£3,222.45 deposit paid", "£6,444.90 due since 10 April"] },
    client: { list: [THEIR_DEPOSIT_IN, "Second payment · £6,444.90 due on acceptance (recorded 10 April 2027)", THEIR_BALANCE], says: ["Next: £6,444.90, due on acceptance (recorded 10 April 2027)."] } },
];

/** The venue's day that the API read it for. */
export const todayOf = (state: State): string => state.told.today ?? NOW.slice(0, 10);
/** Money written down since the page was opened comes on top of what the state holds. */
export const standingFor = (state: State, more = 0): ScheduleStanding => standing({ ...state.told, heldMinor: (state.told.heldMinor ?? 0) + more });

const RECORD: Omit<RecordedPayment, "id" | "amountMinor"> = {
  direction: "received", currency: "GBP", method: "bank_transfer", paidOn: "2027-03-15", depositRequestId: null, reference: "INVENTED-REFERENCE", note: "An office note.",
  wordsRemoved: false, recordedBy: "Catherine Tait", recordedAt: "2027-03-15T09:00:00.000Z", takenBack: null,
};
const records = (state: State, more: number): RecordedPayment[] => [
  ...(more === 0 ? [] : [{ ...RECORD, id: "3a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", amountMinor: more, paidOn: todayOf(state) }]),
  ...(state.told.heldMinor === undefined ? [] : [{ ...RECORD, id: "1a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", amountMinor: state.told.heldMinor, depositRequestId: state.againstIt === true ? state.request?.id ?? null : null }]),
];

export function paymentsAnswer(state: State, more = 0): ProposalPayments {
  const payments = records(state, more), heldMinor = payments.reduce((sum, one) => sum + one.amountMinor, 0);
  return { today: todayOf(state), open: true, acceptedTotalMinor: PRICE.totalMinor, currency: "GBP", receivedMinor: heldMinor, givenBackMinor: 0, heldMinor, payments, schedule: standingFor(state, more) };
}

/** Asked once: the sum is what the client has on its way. */
export const ON_ITS_WAY_CHECK: PaymentChecks = { checks: [
  { kind: "paid_by_card", key: `paid_by_card:${PROCESSING.id}:322245`, paidMinor: 322_245, heldMinor: 322_245, paidOn: "2027-04-19", currency: "GBP", onItsWay: true },
] };

export function writtenAnswer(state: State, more: number): PaymentWritten {
  return { payment: { ...RECORD, id: "3a6d4f7e-1d0b-4e37-9a38-7b1f2f0c9d11", amountMinor: more, paidOn: todayOf(state) }, cardPage: "none", schedule: standingFor(state, more) };
}

export const depositAnswer = (state: State) => ({ availability: "test", requests: state.request === undefined ? [] : [state.request] }) as const;

function deskDeposit(state: State): DeskDeposit {
  const { row: { deposit: { dueSince, ...deposit } } } = state, { depositFirst, parts: [first] } = standingFor(state), today = todayOf(state);
  return { ...deposit, currency: "GBP", ...(depositFirst && first !== undefined ? { first: { ...first, today } } : {}), ...(dueSince === undefined ? {} : { dueSince: { ...dueSince, today } }) };
}
export const rowAnswer = (state: State): DeskProposal => ({
  id: WEDDING, venueId: VENUE_ID, opportunityId: null, enquiryId: null, configurationId: null, title: "Crawford wedding proposal", status: "accepted", currentVersion: 2,
  shareCode: null, sentAt: "2027-03-01T10:00:00.000Z", createdBy: STAFF_ID, createdAt: "2027-02-19T10:00:00.000Z", updatedAt: "2027-03-03T10:00:00.000Z", deletedAt: null,
  dealTitle: null, clientName: "Elaine Crawford", eventDate: state.told.eventDay === undefined ? "2027-06-05" : state.told.eventDay, guestCount: 110, eventType: "wedding",
  latestTotalMinor: PRICE.totalMinor, latestCurrency: "GBP", linkOpenedAt: null, sentVersion: 2, lastSentAt: "2027-03-01T10:00:00.000Z", hasLink: true, linkOpen: true,
  deposit: deskDeposit(state),
});
export const deskAnswer = (state: State) => ({
  data: [rowAnswer(state)], meta: { total: 1, limit: 50, offset: 0 }, statusCounts: { accepted: 1 }, depositsToCome: state.row.deposit.toCome ? 1 : 0, agreementsUnsigned: 0,
});
export const versionAnswer = (state: State): StaffProposalVersion => ({
  id: "00000000-0000-4000-8000-00000000f002", proposalId: WEDDING, version: 2, sourceHash: "a".repeat(64), createdBy: STAFF_ID, createdAt: "2027-03-01T09:30:00.000Z",
  payload: { schemaVersion: "venviewer.proposal-version.v1", title: "Crawford wedding proposal", clientMessage: null, configurationId: null, layoutRevision: null, capacityNote: null,
    quote: PRICE, schedule: state.told.schedule ?? THREE_PAYMENTS },
});

/** The client's link: what they may read, with nothing of a colleague's. */
export function sharedAnswer(state: State) {
  const { schedule = THREE_PAYMENTS, eventDay = "2027-06-05", recordedByVenue = false } = state.told;
  const facts = { guestCount: 110, occasion: "wedding", roomName: "Grand Hall", roomSlug: "grand-hall", eventDate: eventDay };
  return {
    title: "Crawford wedding", status: "accepted", sentAt: "2027-03-01T10:00:00.000Z", venueName: "Trades Hall Glasgow", venueSlug: "trades-hall-glasgow",
    venueAddress: "85 Glassford Street, Glasgow G1 1UH", preparedAt: "2027-03-01T09:30:00.000Z", clientMessage: "The Grand Hall is held for you.", capacityNote: null,
    facts, eventDay, version: 2, sentVersion: 2, linkOpen: true, comments: [], quote: PRICE, schedule,
    accepted: recordedByVenue
      ? { by: "Elaine Crawford", at: "2027-04-01T11:00:00.000Z", recorded: { by: "Elaine Crawford", how: "phone", on: "2027-04-01", at: "2027-04-10T09:00:00.000Z" } }
      : { by: "Elaine Crawford", at: "2027-03-03T12:00:00.000Z" },
  };
}
export function theirPaymentsAnswer(state: State): ClientPayments {
  const { agreedForDay: _agreed, eventDay: _now, depositFirst: _first, ...schedule } = standingFor(state);
  const payments = records(state, 0).map(({ direction, amountMinor, currency, method, paidOn, depositRequestId }): ClientPayment =>
    ({ direction, amountMinor, currency, method, paidOn, depositRequestId, correctedOn: null }));
  return { currency: "GBP", receivedMinor: payments.reduce((sum, one) => sum + one.amountMinor, 0), givenBackMinor: 0, payments, schedule };
}
export const theirDepositAnswer = (state: State) => ({ mode: "test", request: state.request ?? null, payable: state.request?.state === "requested" }) as const;
