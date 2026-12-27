import { and, eq, inArray, isNull } from "drizzle-orm";
import {
  CurrencySchema,
  DEPOSIT_HOLDING_STATES,
  DEPOSIT_PAYABLE_STATES,
  FORMER_COLLEAGUE,
  PAYMENT_CHECK_CODE,
  addRotaDays,
  depositByRecords,
  formatDepositMoney,
  paymentTotals,
  recordsShutCardPage,
  rotaLocalDate,
  type ClientPayments,
  type PaymentCheck,
  type PaymentMethod,
  type PaymentReversalReason,
  type PaymentWritten,
  type ProposalPayments,
  type RecordPaymentData,
  type RecordedPayment,
  type ReversePaymentData,
} from "@omnitwin/types";
import { depositPayments, payments, proposalDepositRequests, proposals, users, venues } from "../../db/schema.js";
import type { Database } from "../../db/client.js";
import { userDisplayName } from "../../utils/user-display-name.js";
import { canManageCommercial } from "../../utils/query.js";
import { acceptedVersion, readsAsAccepted } from "../deposits.js";
import type { RequestActor } from "../requests.js";
import type { DepositPayments } from "./deposit-gateway.js";
import { paymentRowState } from "./deposit-ledger.js";
import { movementOf, movementsOf, recordedPayments, type Recorded } from "./recorded-payments.js";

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
  const attempts = await tx.select().from(depositPayments).where(eq(depositPayments.depositRequestId, request.id));
  return attempts.filter((attempt) => DEPOSIT_PAYABLE_STATES.includes(paymentRowState(attempt)))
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
  const attempts = await tx.select().from(depositPayments).where(eq(depositPayments.depositRequestId, request.id));
  const states = attempts.map(paymentRowState);
  if (states.includes("mismatch")) {
    return refuse(409, "DEPOSIT_SETTLING", "Stripe reported a payment of another amount on this deposit. Look at it in Stripe first. Nothing was recorded.");
  }
  if (states.some((state) => DEPOSIT_HOLDING_STATES.includes(state))) {
    return refuse(409, "DEPOSIT_SETTLING", "The client has paid, or is paying, this deposit by card. Nothing was recorded. If this is other money, record it as not for the deposit.");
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

/** The record this money may be already: of the same reference on any day, or
 *  else paid the same way about the same day, unless the two have references
 *  that tell them apart. On one day those too are asked about. */
function sameAgain(sent: RecordPaymentData, records: readonly Recorded[]): SameAgain | null {
  const reference = referenceRead(sent.reference);
  const alike = records.flatMap(({ row, direction, takenBackBy }): Omit<SameAgain, "sameReference">[] =>
    takenBackBy !== null || direction !== sent.direction || row.amountMinor !== sent.amountMinor || row.method === null || row.paidOn === null
      ? [] : [{ row, method: row.method, paidOn: row.paidOn }]);
  const named = alike.filter(({ row }) => reference !== null && referenceRead(row.reference) === reference).at(-1);
  if (named !== undefined) return { ...named, sameReference: true };
  const [from, until] = [addRotaDays(sent.paidOn, -SAME_AGAIN_DAYS), addRotaDays(sent.paidOn, SAME_AGAIN_DAYS)];
  const near = alike.filter(({ row, method, paidOn }) => method === sent.method && (paidOn === sent.paidOn
    || (paidOn >= from && paidOn <= until && (reference === null || referenceRead(row.reference) === null)))).at(-1);
  return near === undefined ? null : { ...near, sameReference: false };
}
interface SameAgain {
  readonly row: PaymentRow;
  readonly method: PaymentMethod;
  readonly paidOn: string;
  readonly sameReference: boolean;
}

/** What is asked once: usually a slip, sometimes true. */
async function likelySlips(
  tx: PaymentTransaction,
  proposal: ProposalRow,
  sent: RecordPaymentData,
  records: readonly Recorded[],
  today: string,
): Promise<readonly PaymentCheck[]> {
  const checks: PaymentCheck[] = [];
  const again = sameAgain(sent, records);
  if (again !== null) {
    const { row, method, paidOn, sameReference } = again;
    checks.push({
      kind: "same_again", key: `same_again:${row.id}`, sameReference, method, paidOn,
      recordedBy: (await namesOf(tx, [row.recordedBy])).get(row.recordedBy) ?? FORMER_COLLEAGUE,
      recordedAt: row.recordedAt.toISOString(),
    });
  }
  const total = sent.direction === "received" ? await acceptedTotal(tx, proposal) : null;
  const heldMinor = paymentTotals(records.map(movementOf)).heldMinor + sent.amountMinor;
  if (total !== null && heldMinor > total) {
    checks.push({ kind: "over_total", key: `over_total:${String(heldMinor)}`, acceptedTotalMinor: total, heldMinor, currency: POUNDS });
  }
  if (sent.paidOn < addRotaDays(today, -LONG_AGO_DAYS)) checks.push({ kind: "long_ago", key: `long_ago:${sent.paidOn}`, paidOn: sent.paidOn });
  return checks;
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
        && earlier.recordedBy === actor.id && sameWords(earlier, sent);
      return same ? made(tx, earlier, { paymentId: earlier.id, requestId: earlier.depositRequestId }, true) : KEY_REUSED;
    }

    if (!(await readsAsAccepted(tx, proposal))) {
      return refuse(422, "NOT_ACCEPTED", "A payment can be recorded once the client has accepted the proposal.");
    }
    const { today } = await venueToday(tx, proposal.venueId);
    if (sent.paidOn > today) return refuse(422, "PAID_ON_AHEAD", "That day is still to come. Nothing was recorded.", { today });

    // Written only under the proposal's hold, so these stand until this press is done.
    const records = await recordedPayments(tx, [proposal.id]);
    if (sent.depositRequestId !== null) {
      const blocked = await holdDeposit(tx, proposal, sent, sent.depositRequestId, records);
      if (blocked !== null) return blocked;
    }
    if (sent.direction === "given_back") {
      const { heldMinor } = paymentTotals(movementsOf(records, sent.depositRequestId));
      const place = sent.depositRequestId !== null ? "for this deposit"
        : records.some(({ row }) => row.depositRequestId !== null) ? "apart from the deposit" : "on this proposal";
      if (sent.amountMinor > heldMinor) {
        return refuse(409, "MORE_THAN_HELD", heldMinor > 0
          ? `Only ${money(heldMinor)} is recorded as held ${place}, so ${money(sent.amountMinor)} cannot be recorded as given back.`
          : `No money is recorded as held ${place}, so none can be recorded as given back.`, { heldMinor });
      }
    }
    const asked = (await likelySlips(tx, proposal, sent, records, today)).filter((check) => sent.confirmed?.includes(check.key) !== true);
    if (asked.length > 0) {
      return refuse(409, PAYMENT_CHECK_CODE, "Please look at this once more. Nothing has been recorded yet.", { checks: asked });
    }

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
    if (target.direction === "received" && heldMinor < target.row.amountMinor) {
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

function recordedView({ row, direction, takenBackBy }: Recorded, names: ReadonlyMap<string, string>): RecordedPayment {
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
    recordedBy: names.get(row.recordedBy) ?? FORMER_COLLEAGUE,
    recordedAt: row.recordedAt.toISOString(),
    takenBack: takenBackBy === null ? null : {
      reason: reasonOf(takenBackBy),
      note: takenBackBy.note,
      wordsRemoved: takenBackBy.wordsRemovedAt !== null,
      by: names.get(takenBackBy.recordedBy) ?? FORMER_COLLEAGUE,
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

/** One proposal's records as the team reads them. */
export async function teamPayments(db: Reader, proposal: ProposalRow): Promise<ProposalPayments> {
  const records = await recordedPayments(db, [proposal.id]);
  const names = await namesOf(db, records.flatMap(({ row, takenBackBy }) => [row.recordedBy, ...(takenBackBy === null ? [] : [takenBackBy.recordedBy])]));
  const open = await readsAsAccepted(db, proposal);
  return {
    today: (await venueToday(db, proposal.venueId)).today,
    open,
    acceptedTotalMinor: open ? await acceptedTotal(db, proposal) : null,
    currency: POUNDS,
    ...paymentTotals(records.map(movementOf)),
    payments: newestMoneyFirst(records).map((record) => recordedView(record, names)),
  };
}

/** One record as the team reads it, after a press. */
export async function onePayment(db: Reader, proposalId: string, paymentId: string): Promise<RecordedPayment> {
  const record = (await recordedPayments(db, [proposalId])).find(({ row }) => row.id === paymentId);
  if (record === undefined) throw new Error("a payment just recorded is not there");
  const { row, takenBackBy } = record;
  return recordedView(record, await namesOf(db, [row.recordedBy, ...(takenBackBy === null ? [] : [takenBackBy.recordedBy])]));
}

/** What the client's link shows of them: nobody's name, no words, and not why one was taken back. */
export async function clientPayments(db: Reader, proposal: Pick<ProposalRow, "id" | "venueId">): Promise<ClientPayments> {
  const records = await recordedPayments(db, [proposal.id]);
  const { timeZone } = await venueToday(db, proposal.venueId);
  const { receivedMinor, givenBackMinor } = paymentTotals(records.map(movementOf));
  return {
    currency: POUNDS,
    receivedMinor,
    givenBackMinor,
    payments: newestMoneyFirst(records).map((record) => {
      const { direction, amountMinor, currency, method, paidOn, depositRequestId } = recordedView(record, new Map());
      return {
        direction, amountMinor, currency, method, paidOn, depositRequestId,
        correctedOn: record.takenBackBy === null ? null : rotaLocalDate(record.takenBackBy.recordedAt.getTime(), timeZone),
      };
    }),
  };
}
