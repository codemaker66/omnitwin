import { asc, eq, inArray } from "drizzle-orm";
import {
  CONFIRM_RULE_NOT_MET,
  missingFacts,
  newBookingRefusedByRule,
  refusedByRule,
  type ConfirmBasis,
  type ConfirmRule,
} from "@omnitwin/types";
import { bookingConfirmations, depositPayments, proposalDepositRequests, proposals, venueConfirmRules } from "../db/schema.js";
import type { BookingDbConn, BookingMutationDeny, BookingRow } from "./booking-mutations.js";
import { bookingReadiness, factsOf, proposalsOf, type FoundFacts, type JoinedBooking } from "./booking-readiness.js";
import { ruleOf } from "./confirm-rule.js";

// ---------------------------------------------------------------------------
// The venue's rule, held where a booking is confirmed (T-1116). Every way there
// goes through it: the Diary over REST and its live channel, the planner's
// When ribbon, a new booking written as confirmed, and an administrator's
// step. A venue without a rule reads one row more, and nothing else changes.
//
// It is judged inside the transaction that confirms, once the booking is held,
// and holds what it reads until that commits, in the house's order (docs/
// engineering/the-spine.md: bookings, the proposal, the enquiry, the deal, the
// event): the rule, then every proposal the booking could rest on, by id, then
// the card payments of their deposits, by id. Each writer of a fact holds one
// of these: an acceptance, a withdrawal, an agreement, a signature, a deposit
// request and a payment written down or taken back hold the proposal, and a
// word from Stripe holds the card payment. So a deposit taken back a moment
// before is seen, and one taken back a moment later comes after a confirmation
// that is on record with what stood.
//
// Nothing of theirs is written here. The proposals are held FOR NO KEY UPDATE,
// so that of two confirmations that would rest on one of them the second reads
// what the first kept: one deposit never stands under confirmed bookings on two
// runs of days. The rule and the payments are held FOR SHARE.
// ---------------------------------------------------------------------------

export type RuleJudgement =
  /** The venue has no rule: it confirms as before, and nothing more is kept. */
  | { readonly kind: "no_rule" }
  | { readonly kind: "refused"; readonly deny: BookingMutationDeny }
  | { readonly kind: "may"; readonly under: ConfirmedUnder };

/** What a confirmation rested on, to be written with it. */
export interface ConfirmedUnder {
  readonly rule: ConfirmRule;
  readonly revision: number;
  readonly basis: ConfirmBasis;
  /** Null when the rule was met. */
  readonly exceptionReason: string | null;
}

async function judge(tx: BookingDbConn, venueId: string, joined: JoinedBooking): Promise<
  | { readonly kind: "no_rule" }
  | { readonly kind: "judged"; readonly rule: ConfirmRule; readonly revision: number; readonly facts: FoundFacts }
> {
  const [row] = await tx.select().from(venueConfirmRules).where(eq(venueConfirmRules.venueId, venueId)).limit(1).for("share");
  const rule = row === undefined ? null : ruleOf(row);
  if (row === undefined || rule === null) return { kind: "no_rule" };

  const candidates = (await proposalsOf(tx, venueId, [joined])).map(({ id }) => id);
  if (candidates.length > 0) {
    await tx.select({ id: proposals.id }).from(proposals).where(inArray(proposals.id, candidates)).orderBy(asc(proposals.id)).for("no key update");
    await tx.select({ id: depositPayments.id }).from(depositPayments)
      .where(inArray(
        depositPayments.depositRequestId,
        tx.select({ id: proposalDepositRequests.id }).from(proposalDepositRequests).where(inArray(proposalDepositRequests.proposalId, candidates)),
      ))
      .orderBy(asc(depositPayments.id))
      .for("share");
  }
  // Read again now that nothing of it can change.
  const facts = (await factsOf(tx, venueId, [joined])).get(joined.id);
  if (facts === undefined) throw new Error("a booking's facts were not read");
  return { kind: "judged", rule, revision: row.revision, facts };
}

/**
 * Whether this booking may be confirmed now. Call with the booking held, and
 * no enquiry, deal or event yet. A reason given where the rule is met is not
 * kept: there was no exception.
 */
export async function judgeConfirmation(
  tx: BookingDbConn,
  booking: BookingRow,
  exceptionReason: string | undefined,
  holdOwnerRoles: ReadonlySet<string>,
): Promise<RuleJudgement> {
  const judged = await judge(tx, booking.venueId, booking);
  if (judged.kind === "no_rule") return judged;
  const { rule, revision, facts } = judged;
  if (missingFacts(rule, facts.basis).length === 0) return { kind: "may", under: { rule, revision, basis: facts.basis, exceptionReason: null } };
  if (rule.allowsException && exceptionReason !== undefined) return { kind: "may", under: { rule, revision, basis: facts.basis, exceptionReason } };
  // Whoever may confirm a booking may see its money.
  const details = await bookingReadiness(tx, booking, true, holdOwnerRoles);
  return { kind: "refused", deny: { ok: false, status: 409, code: CONFIRM_RULE_NOT_MET, error: refusedByRule(rule, details), details } };
}

/**
 * Whether a booking may be written as confirmed from the start. There is
 * nowhere to give a reason, so where the rule is not met it is made
 * provisional first, and confirmed from there.
 */
export async function judgeNewConfirmed(tx: BookingDbConn, venueId: string, booking: Pick<JoinedBooking, "eventId" | "startsAt" | "endsAt">): Promise<RuleJudgement> {
  const judged = await judge(tx, venueId, { ...booking, id: "new", enquiryId: null });
  if (judged.kind === "no_rule") return judged;
  const { rule, revision, facts } = judged;
  if (missingFacts(rule, facts.basis).length === 0) return { kind: "may", under: { rule, revision, basis: facts.basis, exceptionReason: null } };
  return {
    kind: "refused",
    deny: {
      ok: false, status: 409, code: CONFIRM_RULE_NOT_MET,
      error: newBookingRefusedByRule(rule, facts),
    },
  };
}

/** Keeps what a confirmation rested on, in its own transaction. */
export async function keepConfirmation(
  tx: BookingDbConn,
  booking: Pick<BookingRow, "id" | "venueId">,
  confirmedBy: string,
  under: ConfirmedUnder,
  told: number,
): Promise<void> {
  await tx.insert(bookingConfirmations).values({
    venueId: booking.venueId,
    bookingId: booking.id,
    ...under.rule,
    ruleRevision: under.revision,
    basis: under.basis,
    isException: under.exceptionReason !== null,
    exceptionReason: under.exceptionReason,
    told,
    confirmedBy,
  });
}
