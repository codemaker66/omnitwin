import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  CurrencySchema,
  DEPOSIT_HOLDING_STATES,
  DEPOSIT_PAYABLE_STATES,
  FORMER_COLLEAGUE,
  PAYMENT_CHECK_CODE,
  SAME_AGAIN_NAMED,
  addRotaDays,
  depositByRecords,
  depositStandsAt,
  formatDepositMoney,
  paymentTotals,
  recordsShutCardPage,
  rotaLocalDate,
  sameAgainKey,
  invoicesFor,
  longDay,
  type ClientPayments,
  type PaymentCheck,
  type PaymentChecks,
  type PaymentMethod,
  type PaymentReversalReason,
  type PaymentWritten,
  type ProposalPayments,
  type RecordPaymentData,
  type RecordedPayment,
  type ReturnOf,
  type ReturnablePayment,
  type ReversePaymentData,
  type SayWhichPayment,
} from "@omnitwin/types";
import { payments, proposalDepositRequests, proposals, users, venues } from "../../db/schema.js";
import type { Database } from "../../db/client.js";
import { userDisplayName } from "../../utils/user-display-name.js";
import { canManageCommercial } from "../../utils/query.js";
import { acceptedVersion, proposalDepositViews, readsAsAccepted } from "../deposits.js";
import { payToForClient } from "../pay-to.js";
import type { RequestActor } from "../requests.js";
import { acceptedAsItStands, cardHeldMinor, heldOnProposal, scheduleOnPages } from "../schedule-standing.js";
import type { DepositPayments } from "./deposit-gateway.js";
import { cardPaymentState, cardPayments, holdCardPayment, type CardPayment } from "./card-payments.js";
import { couldBe, paymentNamed, paymentsThatCame } from "./payments-that-came.js";
import { movementOf, movementsOf, ownMoney, recordedPayments, reversalKeyOf, type Recorded } from "./recorded-payments.js";

// ---------------------------------------------------------------------------
// Payments the venue took itself (T-943): the one writer of "payments", and
// what the team's page and the client's link read of them. What a deposit
// makes of them is read through recorded-payments.ts, which writes nothing.
//
// One transaction for each press. Its locks, in the order every writer of
// these tables takes them: the proposal, then the deposit request it is for.
// Under the proposal's, two colleagues who record on one proposal queue, so
// the second is told of the first's; a deletion, and an erasure of anybody the
// proposal is about, hold the same row, so they come wholly before or wholly
// after (one that only takes a name out of a payment's words holds the
// payment). Under the request's, a
// card page is never opened, nor the request withdrawn, beside money that is
// being recorded against it.
//
// The order of the questions: may they; is this the same press sent again;
// can it be recorded at all; is it a likely slip. The same press comes before
// the rest, so an answer that was lost is given again however things have
// moved on since.
//
// Money given back names the payment that it was of (T-NNN): one of these, or
// one the client made by card. No more goes back of it than is left, with what
// Stripe refunded counted, and while it stands the payment is not taken back.
// A payment by card is held before it is read (holdCardPayment), after its
// deposit request: a refund that Stripe reports in the same moment comes wholly
// before this, and is asked about, or wholly after, and its notice says so.
// A record that names none, from a page or a day before this, stays as it is
// until a colleague says which it was: sayWhichPayment.
//
// Nothing here moves money, tells anybody or changes the Diary.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;
type PaymentTransaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
type PaymentRow = typeof payments.$inferSelect;
type ProposalRow = typeof proposals.$inferSelect;

/** The payments' own currency: the product takes pounds only. */
const POUNDS = "GBP";
/** A day further back than this is asked about once: a year typed wrongly in January, most often. */
const LONG_AGO_DAYS = 180;
/** Two colleagues work through one bank statement on two days, and the form
 *  begins on today: the same money within a week of itself is asked about. */
const SAME_AGAIN_DAYS = 7;

export interface PaymentRefusal {
  readonly kind: "refused";
  readonly status: 403 | 404 | 409 | 422;
  readonly body: { readonly error: string; readonly code: string; readonly details?: unknown };
}

/** A record made, or the one the same press had made, with the client's card pages that must now be closed. */
export interface PaymentMade {
  readonly kind: "made";
  readonly proposalId: string;
  readonly venueId: string;
  readonly paymentId: string;
  readonly replay: boolean;
  readonly openCardPages: readonly string[];
}

function refuse(status: PaymentRefusal["status"], code: string, error: string, details?: unknown): PaymentRefusal {
  return { kind: "refused", status, body: { error, code, ...(details === undefined ? {} : { details }) } };
}

const money = (minor: number): string => formatDepositMoney(minor, POUNDS);

/** The proposal, held until the transaction ends; or why this person cannot record on it. */
async function holdForPayment(tx: PaymentTransaction, actor: RequestActor, proposalId: string): Promise<ProposalRow | PaymentRefusal> {
  const [proposal] = await tx.select().from(proposals)
    .where(and(eq(proposals.id, proposalId), isNull(proposals.deletedAt)))
    .for("update");
  if (proposal === undefined) return refuse(404, "NOT_FOUND", "Proposal not found");
  if (!canManageCommercial(actor, proposal.venueId)) return refuse(403, "FORBIDDEN", "Insufficient permissions");
  return proposal;
}

function isRefusal(value: ProposalRow | PaymentRefusal): value is PaymentRefusal {
  return "kind" in value;
}

/** What this key already wrote at the venue. */
async function writtenByKey(tx: PaymentTransaction, venueId: string, key: string): Promise<PaymentRow | undefined> {
  const [row] = await tx.select().from(payments)
    .where(and(eq(payments.venueId, venueId), eq(payments.idempotencyKey, key)))
    .limit(1);
  return row;
}

const KEY_REUSED = refuse(409, "IDEMPOTENCY_KEY_REUSED", "That key was already used for another payment.");

/** The words as sent; ones taken out since by an erasure cannot be compared, and the rest is. */
function sameWords(row: PaymentRow, sent: { readonly reference: string | null; readonly note: string | null }): boolean {
  return row.wordsRemovedAt !== null || (row.reference === sent.reference && row.note === sent.note);
}

/** The request's card pages that can still be paid, when what is recorded against it shuts them. */
async function cardPagesToClose(tx: PaymentTransaction, requestId: string | null): Promise<readonly string[]> {
  if (requestId === null) return [];
  const [request] = await tx.select().from(proposalDepositRequests).where(eq(proposalDepositRequests.id, requestId)).limit(1);
  if (request === undefined) return [];
  const records = await recordedPayments(tx, [request.proposalId]);
  if (!recordsShutCardPage(request.amountMinor, movementsOf(records, request.id))) return [];
  const attempts = await cardPayments(tx, [request.id], records);
  return attempts.filter((attempt) => DEPOSIT_PAYABLE_STATES.includes(cardPaymentState(attempt)))
    .map((attempt) => attempt.stripeCheckoutSessionId);
}

async function made(tx: PaymentTransaction, row: PaymentRow, shown: { readonly paymentId: string; readonly requestId: string | null }, replay: boolean): Promise<PaymentMade> {
  return {
    kind: "made", proposalId: row.proposalId, venueId: row.venueId, paymentId: shown.paymentId, replay,
    openCardPages: await cardPagesToClose(tx, shown.requestId),
  };
}

/** The deposit request a payment names, held; or why it cannot be recorded against it. */
async function holdDeposit(
  tx: PaymentTransaction,
  proposal: ProposalRow,
  sent: Pick<RecordPaymentData, "direction">,
  requestId: string,
  records: readonly Recorded[],
): Promise<PaymentRefusal | null> {
  const [request] = await tx.select().from(proposalDepositRequests)
    .where(and(eq(proposalDepositRequests.id, requestId), eq(proposalDepositRequests.proposalId, proposal.id)))
    .for("update");
  // Money goes back from where it was recorded, whatever became of the request since.
  if (request !== undefined && sent.direction === "given_back") return null;
  if (request === undefined || request.cancelledAt !== null) {
    return refuse(409, "DEPOSIT_REQUEST_CHANGED", "This deposit is no longer the one being asked for. Nothing was recorded. Reload the proposal to see where it stands.");
  }
  if (request.currency !== POUNDS) {
    return refuse(409, "DEPOSIT_OTHER_CURRENCY", `This deposit is asked for in ${request.currency}, and payments are recorded in pounds only. Nothing was recorded.`);
  }
  const states = (await cardPayments(tx, [request.id], records)).map(cardPaymentState);
  if (states.includes("mismatch")) {
    return refuse(409, "DEPOSIT_SETTLING", "Stripe reported a payment of another amount on this deposit. Look at it in Stripe first. Nothing was recorded.");
  }
  if (states.some((state) => DEPOSIT_HOLDING_STATES.includes(state))) {
    return refuse(409, "DEPOSIT_SETTLING", "The client has paid this deposit on their link, or their bank payment is on its way. Nothing was recorded. If this is other money, record it as not for the deposit.");
  }
  if (depositByRecords(request.amountMinor, movementsOf(records, request.id)) === "paid") {
    return refuse(409, "DEPOSIT_ALREADY_RECORDED", "This deposit is already recorded as paid. Nothing was recorded. If this is other money, record it as not for the deposit.");
  }
  return null;
}

async function venueToday(db: Reader, venueId: string): Promise<{ readonly today: string; readonly timeZone: string }> {
  const [venue] = await db.select({ timeZone: venues.timezone }).from(venues).where(eq(venues.id, venueId)).limit(1);
  if (venue === undefined) throw new Error("a proposal's venue is not there");
  return { today: rotaLocalDate(Date.now(), venue.timeZone), timeZone: venue.timeZone };
}

/** The accepted quote's total, when it is in pounds. */
async function acceptedTotal(db: Reader, proposal: ProposalRow): Promise<number | null> {
  const accepted = await acceptedVersion(db, { id: proposal.id, status: "accepted", sentVersion: proposal.sentVersion });
  return accepted?.quote?.currency === POUNDS ? accepted.quote.totalMinor : null;
}

/** A reference as it is compared: "FT 0099 ada" is "ft-0099 ADA"; null for none. */
function referenceRead(reference: string | null): string | null {
  const read = (reference ?? "").normalize("NFKC").toUpperCase().replace(/[^\p{L}\p{N}]/gu, "");
  return read === "" ? null : read;
}

/** A record that the money now being written down may be already. */
interface Alike {
  readonly row: PaymentRow;
  readonly method: PaymentMethod;
  readonly paidOn: string;
  /** Null where one of the two has no reference to compare. */
  readonly sameReference: boolean | null;
}

/**
 * Every record of the same money: of the same reference on any day, or paid
 * the same way within a week, whatever their references say, for two people
 * seldom copy one bank line alike. The most alike comes first: of the same
 * day, then of the same reference, then of the same week, then the newest (the
 * records come in the order they were written down).
 */
function recordsAlike(sent: RecordPaymentData, records: readonly Recorded[]): readonly Alike[] {
  const reference = referenceRead(sent.reference);
  const [from, until] = [addRotaDays(sent.paidOn, -SAME_AGAIN_DAYS), addRotaDays(sent.paidOn, SAME_AGAIN_DAYS)];
  const sameWeek = (paidOn: string): boolean => paidOn >= from && paidOn <= until;
  const first = (is: (one: Alike) => boolean) => (a: Alike, b: Alike): number => Number(is(b)) - Number(is(a));
  const [ofTheDay, ofTheReference, ofTheWeek] = [
    first(({ paidOn }) => paidOn === sent.paidOn), first(({ sameReference }) => sameReference === true), first(({ paidOn }) => sameWeek(paidOn)),
  ];
  return records.flatMap(({ row, direction, takenBackBy }): Alike[] => {
    if (takenBackBy !== null || direction !== sent.direction || row.amountMinor !== sent.amountMinor || row.method === null || row.paidOn === null) return [];
    const its = referenceRead(row.reference);
    const one: Alike = { row, method: row.method, paidOn: row.paidOn, sameReference: reference === null || its === null ? null : its === reference };
    return one.sameReference === true || (one.method === sent.method && sameWeek(one.paidOn)) ? [one] : [];
  }).reverse().sort((a, b) => ofTheDay(a, b) || ofTheReference(a, b) || ofTheWeek(a, b) || b.paidOn.localeCompare(a.paidOn));
}

/** The deposit in force, when what it still wants is exactly this money, and the money is written down for something else. */
async function depositStillDue(
  tx: PaymentTransaction,
  proposal: ProposalRow,
  sent: RecordPaymentData,
  records: readonly Recorded[],
): Promise<PaymentCheck | null> {
  if (sent.direction !== "received" || sent.depositRequestId !== null) return null;
  const [request] = await tx.select().from(proposalDepositRequests)
    .where(and(eq(proposalDepositRequests.proposalId, proposal.id), isNull(proposalDepositRequests.cancelledAt)))
    .limit(1);
  if (request?.currency !== POUNDS) return null;
  const attempts = await cardPayments(tx, [request.id], records);
  const movements = movementsOf(records, request.id);
  const state = depositStandsAt({ cancelled: false, amountMinor: request.amountMinor }, attempts.map((attempt) => ({ state: cardPaymentState(attempt) })), movements);
  const dueMinor = request.amountMinor - paymentTotals(movements).heldMinor;
  if (state !== "requested" || dueMinor !== sent.amountMinor) return null;
  return { kind: "deposit_still_due", key: `deposit_still_due:${request.id}:${String(dueMinor)}`, depositMinor: request.amountMinor, dueMinor, currency: POUNDS };
}

/**
 * What the client paid on their link that this money can be, written down for something else: a request that holds exactly
 * so much by Stripe's record, or has a payment of exactly so much on its way, which may still fail. One withdrawn since it was
 * paid counts too: its money is there. The key is one for both, so a yes given while it was on its way stands once it has come.
 * A payment against the very request that holds such money never comes this far: holdDeposit refuses it.
 */
async function paidByCard(tx: PaymentTransaction, proposal: ProposalRow, sent: RecordPaymentData, timeZone: string): Promise<PaymentCheck[]> {
  if (sent.direction !== "received") return [];
  return (await proposalDepositViews(tx, proposal.id)).flatMap(({ id, payments: attempts }): PaymentCheck[] => {
    const check = { kind: "paid_by_card", key: `paid_by_card:${id}:${String(sent.amountMinor)}`, heldMinor: sent.amountMinor, currency: POUNDS } as const;
    if (cardHeldMinor(attempts) === sent.amountMinor) {
      const paid = attempts.filter(({ state }) => state === "paid" || state === "partially_refunded");
      const paidAt = paid.map((attempt) => Date.parse(attempt.paidAt ?? attempt.createdAt));
      return [{ ...check, paidMinor: paid.reduce((sum, { amountMinor }) => sum + amountMinor, 0), paidOn: rotaLocalDate(Math.max(...paidAt), timeZone) }];
    }
    const settling = attempts.find(({ state, amountMinor }) => state === "processing" && amountMinor === sent.amountMinor);
    if (settling === undefined) return [];
    return [{ ...check, paidMinor: sent.amountMinor, paidOn: rotaLocalDate(Date.parse(settling.lastEventAt ?? settling.createdAt), timeZone), onItsWay: true }];
  });
}

/** The client's payments by card on a proposal, of every request it ever had. */
export async function cardPaymentsOn(db: Reader, proposalId: string, records: readonly Recorded[]): Promise<readonly CardPayment[]> {
  const requests = await db.select({ id: proposalDepositRequests.id }).from(proposalDepositRequests).where(eq(proposalDepositRequests.proposalId, proposalId));
  return cardPayments(db, requests.map(({ id }) => id), records);
}

/** Money that Stripe gave back itself of the payment now said to have been given back: a colleague can have met it on a statement. */
function refundedByCard(returnOf: ReturnOf | undefined, cards: readonly CardPayment[], timeZone: string): PaymentCheck[] {
  const card = returnOf?.kind === "card" ? cards.find(({ id }) => id === returnOf.id) : undefined;
  if (card === undefined || card.refundedByStripeMinor <= 0) return [];
  const { refundedByStripeMinor: refundedMinor } = card;
  return [{
    kind: "refunded_by_card", key: `refunded_by_card:${card.id}:${String(refundedMinor)}`, refundedMinor, currency: POUNDS,
    refundedOn: rotaLocalDate((card.lastEventAt ?? card.updatedAt).getTime(), timeZone),
  }];
}

const PAYMENT_CHANGED = refuse(409, "PAYMENT_CHANGED", "That payment no longer stands as it did on this page. Nothing was recorded. Reload the proposal to see it.");

/** Why so much cannot have gone back: of the payment it names, or, from a page that does not say one, from the place it names. */
function moreThanThere(sent: RecordPaymentData, records: readonly Recorded[], came: readonly ReturnablePayment[]): PaymentRefusal | null {
  const { returnOf, depositRequestId, amountMinor } = sent;
  if (returnOf !== undefined) {
    const its = came.find(({ kind, id }) => kind === returnOf.kind && id === returnOf.id);
    if (its?.depositRequestId !== depositRequestId) return PAYMENT_CHANGED;
    if (sent.paidOn < its.paidOn) {
      return refuse(422, "BEFORE_IT_CAME", `That payment came on ${longDay(its.paidOn)}, so nothing of it can have gone back before then. Nothing was recorded. Look at the day the money moved, and at which payment it was.`, { paidOn: its.paidOn });
    }
    if (amountMinor <= its.leftMinor) return null;
    return refuse(409, "MORE_THAN_LEFT", its.leftMinor > 0
      ? `Only ${money(its.leftMinor)} is left of that payment, so ${money(amountMinor)} cannot be recorded as given back of it. Nothing was recorded.`
      : "Nothing is left of that payment, so no more can be recorded as given back of it. Nothing was recorded.", { leftMinor: its.leftMinor });
  }
  const { heldMinor } = paymentTotals(movementsOf(records, depositRequestId));
  if (amountMinor <= heldMinor) return null;
  const place = depositRequestId !== null ? "for this deposit"
    : records.some(({ row }) => row.depositRequestId !== null) ? "apart from the deposit" : "on this proposal";
  return refuse(409, "MORE_THAN_HELD", heldMinor > 0
    ? `Only ${money(heldMinor)} is recorded as held ${place}, so ${money(amountMinor)} cannot be recorded as given back.`
    : `No money is recorded as held ${place}, so none can be recorded as given back.`, { heldMinor });
}

/** The columns in which a row names its payment, and whether it names this one. */
function returnColumns(of: ReturnOf | undefined): Pick<typeof payments.$inferInsert, "returnsId" | "returnsKind" | "returnsCardId"> {
  if (of === undefined) return {};
  return of.kind === "card" ? { returnsCardId: of.id } : { returnsId: of.id, returnsKind: "received" };
}
function names(row: PaymentRow, of: ReturnOf | undefined): boolean {
  return row.returnsId === (of?.kind === "recorded" ? of.id : null) && row.returnsCardId === (of?.kind === "card" ? of.id : null);
}

/** What is asked once: usually a slip, sometimes true. Null once everything there is to ask has its yes. */
async function likelySlips(
  tx: PaymentTransaction,
  proposal: ProposalRow,
  sent: RecordPaymentData,
  records: readonly Recorded[],
  cards: readonly CardPayment[],
  { today, timeZone }: Awaited<ReturnType<typeof venueToday>>,
): Promise<PaymentChecks | null> {
  const unanswered = (key: string): boolean => sent.confirmed?.includes(key) !== true;
  const alike = recordsAlike(sent, records).filter((one) => unanswered(sameAgainKey(one.row.id)));
  const named = alike.slice(0, SAME_AGAIN_NAMED);
  const people = await namesOf(tx, named.map(({ row }) => row.recordedBy));
  const checks: PaymentCheck[] = named.map((one) => ({
    kind: "same_again", key: sameAgainKey(one.row.id), paidOn: one.paidOn, method: one.method, reference: one.row.reference, sameReference: one.sameReference,
    recordedBy: people.get(one.row.recordedBy) ?? FORMER_COLLEAGUE,
  }));
  checks.push(...refundedByCard(sent.returnOf, cards, timeZone), ...await paidByCard(tx, proposal, sent, timeZone));
  const due = await depositStillDue(tx, proposal, sent, records);
  if (due !== null) checks.push(due);
  const total = sent.direction === "received" ? await acceptedTotal(tx, proposal) : null;
  const heldMinor = heldOnProposal(await proposalDepositViews(tx, proposal.id), records).heldMinor + sent.amountMinor;
  if (total !== null && heldMinor > total) {
    checks.push({ kind: "over_total", key: `over_total:${String(heldMinor)}`, acceptedTotalMinor: total, heldMinor, currency: POUNDS });
  }
  if (sent.paidOn < addRotaDays(today, -LONG_AGO_DAYS)) checks.push({ kind: "long_ago", key: `long_ago:${sent.paidOn}`, paidOn: sent.paidOn });
  const asked = checks.filter(({ key }) => unanswered(key));
  if (asked.length === 0) return null;
  return { checks: asked, ...(alike.length > named.length ? { moreAlike: alike.length - named.length } : {}) };
}

/** Records money the venue took, or gave back, on a proposal its client accepted. */
export async function recordPayment(
  db: Database,
  press: { readonly actor: RequestActor; readonly proposalId: string; readonly key: string; readonly sent: RecordPaymentData },
): Promise<PaymentRefusal | PaymentMade> {
  const { actor, sent } = press;
  return db.transaction(async (tx) => {
    const proposal = await holdForPayment(tx, actor, press.proposalId);
    if (isRefusal(proposal)) return proposal;

    const earlier = await writtenByKey(tx, proposal.venueId, press.key);
    if (earlier !== undefined) {
      const same = earlier.proposalId === proposal.id && earlier.kind === sent.direction && earlier.amountMinor === sent.amountMinor
        && earlier.method === sent.method && earlier.paidOn === sent.paidOn && earlier.depositRequestId === sent.depositRequestId
        && earlier.recordedBy === actor.id && names(earlier, sent.returnOf) && sameWords(earlier, sent);
      return same ? made(tx, earlier, { paymentId: earlier.id, requestId: earlier.depositRequestId }, true) : KEY_REUSED;
    }

    if (!(await readsAsAccepted(tx, proposal))) {
      return refuse(422, "NOT_ACCEPTED", "A payment can be recorded once the client has accepted the proposal.");
    }
    const day = await venueToday(tx, proposal.venueId);
    const { today } = day;
    if (sent.paidOn > today) return refuse(422, "PAID_ON_AHEAD", "That day is still to come. Nothing was recorded.", { today });

    // Written only under the proposal's hold, so these stand until this press is done.
    const records = await recordedPayments(tx, [proposal.id]);
    if (sent.depositRequestId !== null) {
      const blocked = await holdDeposit(tx, proposal, sent, sent.depositRequestId, records);
      if (blocked !== null) return blocked;
    }
    await holdCardPayment(tx, sent.returnOf, sent.depositRequestId);
    const cards = await cardPaymentsOn(tx, proposal.id, records);
    if (sent.direction === "given_back") {
      const refused = moreThanThere(sent, records, paymentsThatCame(records, cards, day.timeZone));
      if (refused !== null) return refused;
    }
    const asked = await likelySlips(tx, proposal, sent, records, cards, day);
    if (asked !== null) return refuse(409, PAYMENT_CHECK_CODE, "Please look at this once more. Nothing has been recorded yet.", asked);

    const [row] = await tx.insert(payments).values({
      venueId: proposal.venueId,
      proposalId: proposal.id,
      kind: sent.direction,
      amountMinor: sent.amountMinor,
      currency: POUNDS,
      method: sent.method,
      paidOn: sent.paidOn,
      depositRequestId: sent.depositRequestId,
      reference: sent.reference,
      note: sent.note,
      ...returnColumns(sent.returnOf),
      idempotencyKey: press.key,
      recordedBy: actor.id,
    }).onConflictDoNothing({ target: [payments.venueId, payments.idempotencyKey] }).returning();
    // The key was used in the same moment on another proposal, whose row this press does not hold.
    if (row === undefined) return KEY_REUSED;
    return made(tx, row, { paymentId: row.id, requestId: row.depositRequestId }, false);
  });
}

/** Takes a record back, saying why. The payment stays on record as corrected, and counts for nothing from here on. */
export async function reversePayment(
  db: Database,
  press: { readonly actor: RequestActor; readonly proposalId: string; readonly paymentId: string; readonly key: string; readonly sent: ReversePaymentData },
): Promise<PaymentRefusal | PaymentMade> {
  const { actor, sent } = press;
  return db.transaction(async (tx) => {
    const proposal = await holdForPayment(tx, actor, press.proposalId);
    if (isRefusal(proposal)) return proposal;

    const records = await recordedPayments(tx, [proposal.id]);
    const target = records.find(({ row }) => row.id === press.paymentId);
    if (target === undefined) return refuse(404, "NOT_FOUND", "Payment not found");
    const requestId = target.row.depositRequestId;

    const earlier = await writtenByKey(tx, proposal.venueId, press.key);
    if (earlier !== undefined) {
      const same = earlier.reversesId === target.row.id && earlier.reason === sent.reason && earlier.recordedBy === actor.id
        && sameWords(earlier, { reference: null, note: sent.note });
      return same ? made(tx, earlier, { paymentId: target.row.id, requestId }, true) : KEY_REUSED;
    }
    if (target.takenBackBy !== null) {
      return refuse(409, "PAYMENT_ALREADY_TAKEN_BACK", "This payment has been taken back already. Reload the proposal to see it.");
    }
    if (requestId !== null) {
      // A card page opened, or a withdrawal made, comes wholly before this or after.
      await tx.select({ id: proposalDepositRequests.id }).from(proposalDepositRequests).where(eq(proposalDepositRequests.id, requestId)).for("update");
    }
    const { heldMinor } = paymentTotals(movementsOf(records, requestId));
    const wentBack = records.some(({ row, takenBackBy }) => row.returnsId === target.row.id && takenBackBy === null);
    if (wentBack || (target.direction === "received" && heldMinor < target.row.amountMinor)) {
      return refuse(409, "PAYMENT_GIVEN_BACK", "Some of this money is recorded as given back, so the payment cannot be taken back while that stands. Take back the record of the money given back first.");
    }

    const [row] = await tx.insert(payments).values({
      venueId: proposal.venueId,
      proposalId: proposal.id,
      kind: "reversal",
      amountMinor: target.row.amountMinor,
      currency: target.row.currency,
      reversesId: target.row.id,
      reversesKind: target.direction,
      reason: sent.reason,
      note: sent.note,
      idempotencyKey: press.key,
      recordedBy: actor.id,
    }).onConflictDoNothing({ target: [payments.venueId, payments.idempotencyKey] }).returning();
    if (row === undefined) return KEY_REUSED;
    return made(tx, row, { paymentId: target.row.id, requestId }, false);
  });
}

/**
 * Says of money given back which payment it was, where its record does not. A
 * record is never changed, so in one press this one is taken back and written
 * again, the same but for the payment that it now names. The reversal's
 * key is made from the press's, so that the two are known for one.
 */
export async function sayWhichPayment(
  db: Database,
  press: { readonly actor: RequestActor; readonly proposalId: string; readonly paymentId: string; readonly key: string; readonly sent: SayWhichPayment },
): Promise<PaymentRefusal | PaymentMade> {
  const { actor, sent: { returnOf } } = press;
  return db.transaction(async (tx) => {
    const proposal = await holdForPayment(tx, actor, press.proposalId);
    if (isRefusal(proposal)) return proposal;

    const records = await recordedPayments(tx, [proposal.id]);
    const target = records.find(({ row }) => row.id === press.paymentId);
    if (target?.direction !== "given_back") return refuse(404, "NOT_FOUND", "Payment not found");
    const { row: old } = target;

    const earlier = await writtenByKey(tx, proposal.venueId, press.key);
    if (earlier !== undefined) {
      return target.anewAs?.id === earlier.id && names(earlier, returnOf) && earlier.recordedBy === actor.id
        ? made(tx, earlier, { paymentId: earlier.id, requestId: earlier.depositRequestId }, true) : KEY_REUSED;
    }
    if (target.takenBackBy !== null) return refuse(409, "PAYMENT_ALREADY_TAKEN_BACK", "This payment has been taken back already. Reload the proposal to see it.");
    if (old.depositRequestId !== null) {
      // As for any record: a card page opened, or a withdrawal made, comes wholly before this or after.
      await tx.select({ id: proposalDepositRequests.id }).from(proposalDepositRequests).where(eq(proposalDepositRequests.id, old.depositRequestId)).for("update");
    }
    await holdCardPayment(tx, returnOf, old.depositRequestId);
    const { timeZone } = await venueToday(tx, proposal.venueId);
    const came = paymentsThatCame(records, await cardPaymentsOn(tx, proposal.id, records), timeZone);
    if (couldBe(target, records, came)?.some(({ kind, id }) => kind === returnOf.kind && id === returnOf.id) !== true) return PAYMENT_CHANGED;

    const { venueId, proposalId, amountMinor, currency } = old;
    const same = { venueId, proposalId, amountMinor, currency, recordedBy: actor.id };
    const undone = await tx.insert(payments).values({
      ...same, kind: "reversal", reversesId: old.id, reversesKind: "given_back", reason: "other", note: SAID_ANEW, idempotencyKey: reversalKeyOf(press.key),
    }).onConflictDoNothing({ target: [payments.venueId, payments.idempotencyKey] }).returning({ id: payments.id });
    if (undone.length === 0) return KEY_REUSED;
    const [row] = await tx.insert(payments).values({
      ...same, kind: "given_back", method: old.method, paidOn: old.paidOn, depositRequestId: old.depositRequestId, reference: old.reference, note: old.note,
      ...returnColumns(returnOf), idempotencyKey: press.key,
    }).returning();
    if (row === undefined) throw new Error("a payment insert returned no row");
    return made(tx, row, { paymentId: row.id, requestId: row.depositRequestId }, false);
  });
}

/** Why the first record of such money no longer counts, in the words that stand with it. */
const SAID_ANEW = "Written again, with the payment that it was.";

/**
 * Closes the client's open card pages once money is recorded against their
 * deposit, outside the transaction: Stripe, not our record, says whether one
 * was paid in the meantime. The record stands whatever Stripe answers, and
 * the answer to the press says what became of the page.
 */
export async function closeCardPages(
  gateway: DepositPayments,
  sessions: readonly string[],
  onFailure: (sessionId: string, error: unknown) => void,
): Promise<PaymentWritten["cardPage"]> {
  if (sessions.length === 0) return "none";
  if (gateway.status !== "ready") return "open";
  const ends = new Set<PaymentWritten["cardPage"]>();
  for (const session of sessions) {
    try {
      ends.add(await gateway.gateway.closeCheckoutSession(session) === "complete" ? "paid" : "closed");
    } catch (error) {
      onFailure(session, error);
      ends.add("open");
    }
  }
  return (["paid", "open", "closed"] as const).find((end) => ends.has(end)) ?? "none";
}

/** The names of the colleagues who wrote the records; one whose account has gone has none. */
async function namesOf(db: Reader, ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db.select({ id: users.id, name: userDisplayName }).from(users).where(inArray(users.id, [...new Set(ids)]));
  return new Map(rows.flatMap((row) => (row.name === null ? [] : [[row.id, row.name] as const])));
}

function recordedView({ row, direction, takenBackBy }: Recorded, people: ReadonlyMap<string, string>): RecordedPayment {
  if (row.method === null || row.paidOn === null) throw new Error("a recorded payment has no way or no day");
  return {
    id: row.id,
    direction,
    amountMinor: row.amountMinor,
    currency: CurrencySchema.parse(row.currency),
    method: row.method,
    paidOn: row.paidOn,
    depositRequestId: row.depositRequestId,
    reference: row.reference,
    note: row.note,
    wordsRemoved: row.wordsRemovedAt !== null,
    recordedBy: people.get(row.recordedBy) ?? FORMER_COLLEAGUE,
    recordedAt: row.recordedAt.toISOString(),
    takenBack: takenBackBy === null ? null : {
      reason: reasonOf(takenBackBy),
      note: takenBackBy.note,
      wordsRemoved: takenBackBy.wordsRemovedAt !== null,
      by: people.get(takenBackBy.recordedBy) ?? FORMER_COLLEAGUE,
      at: takenBackBy.recordedAt.toISOString(),
    },
  };
}

function reasonOf(reversal: PaymentRow): PaymentReversalReason {
  if (reversal.reason === null) throw new Error("a reversal has no reason");
  return reversal.reason;
}

/** The newest money first; of one day's, the one recorded last. */
function newestMoneyFirst(records: readonly Recorded[]): Recorded[] {
  return [...records].reverse().sort((a, b) => (b.row.paidOn ?? "").localeCompare(a.row.paidOn ?? ""));
}

/** These records as the team reads them: who wrote each down, and of money given back which payment it was, or can have been. */
async function teamViews(
  db: Reader, shown: readonly Recorded[], records: readonly Recorded[], cards: readonly CardPayment[], came: readonly ReturnablePayment[], timeZone: string,
): Promise<readonly RecordedPayment[]> {
  const people = await namesOf(db, shown.flatMap(({ row, takenBackBy }) => [row.recordedBy, ...(takenBackBy === null ? [] : [takenBackBy.recordedBy])]));
  return shown.map((record) => {
    const [returnOf, could] = [paymentNamed(record, records, cards, timeZone), couldBe(record, records, came)];
    return { ...recordedView(record, people), ...(returnOf === undefined ? {} : { returnOf }), ...(could === undefined ? {} : { couldBe: could }) };
  });
}

/** What was given back of the payments by card stands in a list of its own (ProposalPayments.cardReturns). */
function apart<T>(records: readonly Recorded[], views: readonly T[]): { readonly payments: T[]; readonly cardReturns?: T[] } {
  const ofCard = views.filter((_view, index) => records[index]?.row.returnsCardId !== null);
  return { payments: views.filter((view) => !ofCard.includes(view)), ...(ofCard.length === 0 ? {} : { cardReturns: ofCard }) };
}

/** One proposal's records as the team reads them. */
export async function teamPayments(db: Reader, proposal: ProposalRow): Promise<ProposalPayments> {
  const records = await recordedPayments(db, [proposal.id]);
  const { today, timeZone } = await venueToday(db, proposal.venueId);
  const cards = await cardPaymentsOn(db, proposal.id, records);
  const came = paymentsThatCame(records, cards, timeZone);
  const shown = newestMoneyFirst(records);
  const open = await readsAsAccepted(db, proposal);
  return {
    today,
    open,
    acceptedTotalMinor: open ? await acceptedTotal(db, proposal) : null,
    currency: POUNDS,
    ...paymentTotals(ownMoney(records).map(movementOf)),
    ...apart(shown, await teamViews(db, shown, records, cards, came, timeZone)),
    returnable: came.filter(({ leftMinor }) => leftMinor > 0),
    ...await scheduleOnPages(db, proposal, records),
    ...(open ? await invoicesOnPages(db, proposal.id) : {}),
  };
}

/** What can be invoiced of the accepted version. No key at all where nothing can be worked out from it. */
async function invoicesOnPages(db: Reader, proposalId: string): Promise<Pick<ProposalPayments, "invoices">> {
  const accepted = await acceptedAsItStands(db, proposalId);
  if (accepted === "unread" || accepted === null) return {};
  return { invoices: [...invoicesFor(accepted.payload)] };
}

/** One record as the team reads it after a press, and all of them as they stand with it. */
export async function paymentsWith(db: Reader, proposalId: string, paymentId: string): Promise<Pick<PaymentWritten, "payment" | "payments" | "schedule">> {
  const [proposal] = await db.select().from(proposals).where(eq(proposals.id, proposalId)).limit(1);
  if (proposal === undefined) throw new Error("the proposal of a payment just recorded is not there");
  const all = await teamPayments(db, proposal);
  const payment = [...all.payments, ...all.cardReturns ?? []].find(({ id }) => id === paymentId);
  if (payment === undefined) throw new Error("a payment just recorded is not there");
  return { payment, payments: all, ...(all.schedule === undefined ? {} : { schedule: all.schedule }) };
}

/** What the client's link shows of them: nobody's name, no words, and not why one was taken back; and where to pay what is still due.
 *  Money given back that was written again to say which payment it was is there once: nothing was wrong with it, and nothing moved. */
export async function clientPayments(db: Reader, proposal: Pick<ProposalRow, "id" | "venueId" | "status">): Promise<ClientPayments> {
  const records = await recordedPayments(db, [proposal.id]);
  const { timeZone } = await venueToday(db, proposal.venueId);
  const { receivedMinor, givenBackMinor } = paymentTotals(ownMoney(records).map(movementOf));
  const shown = newestMoneyFirst(records.filter(({ anewAs }) => anewAs === null));
  const { schedule } = await scheduleOnPages(db, proposal, records);
  return {
    currency: POUNDS,
    receivedMinor,
    givenBackMinor,
    ...apart(shown, shown.map((record) => {
      const { direction, amountMinor, currency, method, paidOn, depositRequestId } = recordedView(record, new Map());
      return {
        direction, amountMinor, currency, method, paidOn, depositRequestId,
        correctedOn: record.takenBackBy === null ? null : rotaLocalDate(record.takenBackBy.recordedAt.getTime(), timeZone),
      };
    })),
    ...(schedule === undefined ? {} : { schedule }),
    ...await payToForClient(db, proposal.venueId, schedule, timeZone),
  };
}
