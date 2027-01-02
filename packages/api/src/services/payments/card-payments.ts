import { desc, inArray } from "drizzle-orm";
import { depositPaymentState, type DepositPaymentState } from "@omnitwin/types";
import { depositPayments } from "../../db/schema.js";
import type { Database } from "../../db/client.js";
import { paymentFacts } from "./deposit-ledger.js";
import type { Recorded } from "./recorded-payments.js";

// ---------------------------------------------------------------------------
// The client's payments by card, as they count (T-NNN): what Stripe has
// reported, with the money that the venue gave back of them itself (by bank
// transfer, say) counted as gone back too.
//
// Everything that asks what is held of a card payment, or where one stands,
// reads it here, so that no page and no rule goes on counting money that the
// venue has returned. Two alone read Stripe's own facts: what writes them
// (deposit-ledger.ts), and the notice of one of its reports.
// ---------------------------------------------------------------------------

type CardRow = typeof depositPayments.$inferSelect;

/** `amountRefundedMinor` is all that went back. Only lessReturns makes one: a row as it is stored is not enough for who asks where it stands. */
export interface CardPayment extends CardRow {
  /** Of that, what the card company gave back itself. */
  readonly refundedByStripeMinor: number;
}

/** These payments, less what the standing records give back of them. */
export function lessReturns(rows: readonly CardRow[], records: readonly Recorded[]): readonly CardPayment[] {
  const byHand = new Map<string, number>();
  for (const { row, takenBackBy } of records) {
    if (row.returnsCardId !== null && takenBackBy === null) byHand.set(row.returnsCardId, (byHand.get(row.returnsCardId) ?? 0) + row.amountMinor);
  }
  return rows.map((row) => {
    const refundedByStripeMinor = row.amountRefundedMinor;
    // Stripe can send back afterwards what the venue had given back already: no more than the payment is gone for that.
    const all = Math.min(row.amountMinor, refundedByStripeMinor + (byHand.get(row.id) ?? 0));
    return { ...row, amountRefundedMinor: Math.max(refundedByStripeMinor, all), refundedByStripeMinor };
  });
}

/** The payments by card for these deposit requests, the newest first. */
export async function cardPayments(db: Pick<Database, "select">, requestIds: readonly string[], records: readonly Recorded[]): Promise<readonly CardPayment[]> {
  if (requestIds.length === 0) return [];
  return lessReturns(await db.select().from(depositPayments)
    .where(inArray(depositPayments.depositRequestId, [...requestIds]))
    .orderBy(desc(depositPayments.createdAt)), records);
}

/** Where one stands, with what went back of it. */
export function cardPaymentState(payment: CardPayment): DepositPaymentState {
  return depositPaymentState(paymentFacts(payment));
}
