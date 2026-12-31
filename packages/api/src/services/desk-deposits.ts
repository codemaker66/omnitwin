import { and, desc, eq, inArray, isNull, type SQL } from "drizzle-orm";
import { depositDue, paymentTotals, type DeskDeposit } from "@omnitwin/types";
import { depositPayments, proposalDepositRequests, proposals } from "../db/schema.js";
import type { Database } from "../db/client.js";
import { acceptedWithoutQuote } from "./accepted-quote.js";
import { requestView } from "./deposits.js";
import { movementOf, movementsOf, recordedPayments } from "./payments/recorded-payments.js";

// ---------------------------------------------------------------------------
// Where the deposit of a proposal stands, for the row of each accepted one on
// the Proposals desk (T-943): the request that speaks for it, and what is on
// record against it; or, where the venue never asked for one here, what it has
// written down from this client at all. The one measure is the deposit's own
// (depositStandsAt, depositDue), so a row never disagrees with its panel, nor
// either with the venue's rule for confirming a booking (booking-readiness.ts).
//
// Where the client accepted a version with no quote there is nothing to take a
// deposit from, as the panel says, so the desk says nothing of one and counts
// none, until the venue asks for it or writes a payment down.
// ---------------------------------------------------------------------------

type Reader = Pick<Database, "select">;

/** A deposit as its row says it, and which record says so. */
export interface StandingDeposit {
  readonly desk: DeskDeposit;
  /** The request that speaks for it; null where the venue never asked for one here. */
  readonly requestId: string | null;
  /** The version of the proposal it was asked for; null where the venue never asked. */
  readonly proposalVersion: number | null;
  /** What Stripe took for it, less what has been given back there since. */
  readonly cardHeldMinor: number;
}

/** By proposal: only accepted ones have a deposit to speak of on the desk, and of those the ones with a quote, a request or money on record. */
export async function acceptedDeposits(db: Reader, scope: SQL | undefined): Promise<ReadonlyMap<string, DeskDeposit>> {
  const standing = new Map([...await standingDeposits(db, and(eq(proposals.status, "accepted"), scope))]
    .map(([id, { desk }]): readonly [string, DeskDeposit] => [id, desk]));
  const nothingYet = [...standing].flatMap(([id, { state, heldMinor }]) => (state === "not_asked" && heldMinor <= 0 ? [id] : []));
  for (const id of await acceptedWithoutQuote(db, nothingYet)) standing.delete(id);
  return standing;
}

/** The same of whichever proposals are asked for, one accepted without a quote among them, with the record each was read from. */
export async function standingDeposits(db: Reader, scope: SQL | undefined): Promise<ReadonlyMap<string, StandingDeposit>> {
  const asked = await db.select({ id: proposals.id }).from(proposals).where(and(isNull(proposals.deletedAt), scope));
  const ids = asked.map(({ id }) => id);
  if (ids.length === 0) return new Map();
  const requests = await db.select().from(proposalDepositRequests)
    .where(inArray(proposalDepositRequests.proposalId, ids))
    .orderBy(desc(proposalDepositRequests.createdAt), desc(proposalDepositRequests.id));
  const attempts = requests.length === 0 ? [] : await db.select().from(depositPayments)
    .where(inArray(depositPayments.depositRequestId, requests.map(({ id }) => id)))
    .orderBy(desc(depositPayments.createdAt));
  const records = await recordedPayments(db, ids);

  const requestsOf = groupBy(requests, (row) => row.proposalId);
  const attemptsOf = groupBy(attempts, (row) => row.depositRequestId);
  const recordsOf = groupBy(records, ({ row }) => row.proposalId);
  return new Map(ids.map((id): readonly [string, StandingDeposit] => {
    const mine = recordsOf.get(id) ?? [];
    const views = (requestsOf.get(id) ?? []).map((row) => requestView(row, attemptsOf.get(row.id) ?? [], movementsOf(mine, row.id)));
    // The request in force; else a withdrawn one the client had paid all the same.
    const speaks = views.find((view) => view.cancelledAt === null)
      ?? views.find((view) => view.state !== "cancelled" && view.state !== "requested");
    if (speaks === undefined) {
      const { heldMinor } = paymentTotals(mine.map(movementOf));
      return [id, { desk: { state: "not_asked", amountMinor: null, heldMinor, currency: "GBP", toCome: heldMinor <= 0 }, requestId: null, proposalVersion: null, cardHeldMinor: 0 }];
    }
    const { heldMinor } = paymentTotals(movementsOf(mine, speaks.id));
    return [id, {
      desk: { state: speaks.state, amountMinor: speaks.amountMinor, heldMinor, currency: speaks.currency, toCome: depositDue(speaks) !== null },
      requestId: speaks.id,
      proposalVersion: speaks.proposalVersion,
      cardHeldMinor: speaks.payments.filter(({ state }) => state === "paid" || state === "partially_refunded")
        .reduce((held, payment) => held + payment.amountMinor - payment.amountRefundedMinor, 0),
    }];
  }));
}

function groupBy<T>(rows: readonly T[], keyOf: (row: T) => string): ReadonlyMap<string, readonly T[]> {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const group = groups.get(keyOf(row));
    if (group === undefined) groups.set(keyOf(row), [row]);
    else group.push(row);
  }
  return groups;
}
