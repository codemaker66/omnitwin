import { and, eq, isNull } from "drizzle-orm";
import { depositDue, depositStandsAt, type AcceptedDue, type AcceptedDueDetails } from "@omnitwin/types";
import { depositPayments, proposalDepositRequests } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { paymentRowState } from "./payments/deposit-ledger.js";
import { movementsOf, recordedPayments } from "./payments/recorded-payments.js";
import { standingSignature } from "./contract-signatures.js";
import { latestContractVersion } from "./contracts.js";

// ---------------------------------------------------------------------------
// What is still due on an accepted proposal (Plan 19 L5): money on the deposit
// request in force, and a signature on the latest contract version. While
// either is due the proposal stays accepted: archiving it, or any other move
// out of accepted, would leave the client with a deposit they can no longer
// pay or a contract they can no longer sign (both ask for an accepted
// proposal), and nothing at the venue would have said so. One way past, for
// a signature alone: an archive refused for it may be made again as a step
// of its own (`archivesUnsigned`), and the history it writes in the same
// transaction says which contract version was left unsigned, by whom and
// when. Money due has no way past.
//
// Read inside the transaction that holds the proposal's row. A deposit is
// asked for, a contract prepared, a signature kept and a payment the venue
// took, or a signature it wrote down, recorded or taken back only under that same hold, so none of them can
// land between this read and the move. Everything that changes the deposit
// without the hold moves it one way only, towards
// nothing due: a payment landing, a request withdrawn. A read that is a moment
// behind one of those refuses once, and the next press goes through. The one
// exception: Stripe reporting, late, another amount for a payment it reported
// paid turns the request into a mismatch (once seen, a mismatch stays); on a
// proposal already archived it then shows, read only, for the venue to settle
// in Stripe. A recorded payment taken back after the archive does the same: the
// record says what is so, and the deposit it had met shows as asked for again;
// so does a recorded signature, and the contract then shows as not signed.
//
// Nothing else stops a proposal leaving accepted: any new way out of accepted
// asks this first, inside the same hold.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;

/** What is still due on the proposal, with the version left unsigned (its id and number), or null when nothing is. */
export async function acceptedDue(db: Reader, proposalId: string): Promise<AcceptedDueDetails | null> {
  // At most one request is in force (proposal_deposit_requests_one_in_force).
  const [inForce] = await db.select().from(proposalDepositRequests)
    .where(and(eq(proposalDepositRequests.proposalId, proposalId), isNull(proposalDepositRequests.cancelledAt)))
    .limit(1);
  let deposit: AcceptedDue["deposit"] = null;
  if (inForce !== undefined) {
    const attempts = await db.select().from(depositPayments).where(eq(depositPayments.depositRequestId, inForce.id));
    const movements = movementsOf(await recordedPayments(db, [proposalId]), inForce.id);
    const state = depositStandsAt({ cancelled: false, amountMinor: inForce.amountMinor }, attempts.map((attempt) => ({ state: paymentRowState(attempt) })), movements);
    deposit = depositDue({ state, cancelledAt: inForce.cancelledAt });
  }
  // Only the latest version can be signed; an earlier signature does not sign it. One the venue wrote down counts as
  // the client's own does, until it is taken back.
  let contract: AcceptedDue["contract"] = null;
  let contractVersionId: string | null = null;
  let contractVersion: number | null = null;
  const latest = await latestContractVersion(db, proposalId);
  if (latest !== undefined && await standingSignature(db, latest.id) === null) {
    contract = "unsigned";
    contractVersionId = latest.id;
    contractVersion = latest.version;
  }
  return deposit === null && contract === null ? null : { deposit, contract, contractVersionId, contractVersion };
}

/**
 * Whether an archive goes through with the contract unsigned: the second
 * step, taken after a refusal that named only the signature. Only an
 * archive; never while money is due (a deposit still refuses, with no way
 * past it); and only naming the very version left unsigned on this
 * proposal, so the step cannot be carried to another proposal, nor past a
 * version prepared since it was refused.
 */
export function archivesUnsigned(due: AcceptedDueDetails, toStatus: string, namedVersionId: string | undefined): boolean {
  return toStatus === "archived" && due.deposit === null && due.contract === "unsigned"
    && namedVersionId !== undefined && namedVersionId === due.contractVersionId;
}
