import { asc, inArray } from "drizzle-orm";
import type { PaymentDirection, PaymentMovement } from "@omnitwin/types";
import { payments } from "../../db/schema.js";
import type { Database } from "../../db/client.js";

// ---------------------------------------------------------------------------
// The venue's own records of money, read (T-943): each payment with what took
// it back, in the order they were let through. Everything that asks where a
// deposit stands reads them here, beside Stripe's attempts: a request can be
// paid by either. What writes them is hand-payments.ts.
// ---------------------------------------------------------------------------

type PaymentRow = typeof payments.$inferSelect;

/** A payment as recorded, and the reversal that took it back, if one did. */
export interface Recorded {
  readonly row: PaymentRow;
  readonly direction: PaymentDirection;
  readonly takenBackBy: PaymentRow | null;
}

/** These proposals' records, the first let through first. */
export async function recordedPayments(db: Pick<Database, "select">, proposalIds: readonly string[]): Promise<readonly Recorded[]> {
  if (proposalIds.length === 0) return [];
  const rows = await db.select().from(payments)
    .where(inArray(payments.proposalId, [...proposalIds]))
    .orderBy(asc(payments.recordedAt), asc(payments.id));
  const reversals = new Map(rows.flatMap((row) => (row.reversesId === null ? [] : [[row.reversesId, row] as const])));
  return rows.flatMap((row): Recorded[] => (row.kind === "reversal"
    ? [] : [{ row, direction: row.kind, takenBackBy: reversals.get(row.id) ?? null }]));
}

/** One record as the sums read it. */
export function movementOf({ row, direction, takenBackBy }: Recorded): PaymentMovement {
  return { direction, amountMinor: row.amountMinor, takenBack: takenBackBy !== null };
}

/** The movements set against one deposit request; or, for null, those set against none. */
export function movementsOf(records: readonly Recorded[], depositRequestId: string | null): readonly PaymentMovement[] {
  return records.filter(({ row }) => row.depositRequestId === depositRequestId).map(movementOf);
}
