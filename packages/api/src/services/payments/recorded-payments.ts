import { createHash } from "node:crypto";
import { asc, inArray } from "drizzle-orm";
import type { PaymentDirection, PaymentMovement } from "@omnitwin/types";
import { payments } from "../../db/schema.js";
import type { Database } from "../../db/client.js";

// ---------------------------------------------------------------------------
// The venue's own records of money, read (T-943): each payment with what took
// it back, in the order they were let through. Everything that asks where a
// deposit stands reads them here, beside Stripe's attempts: a request can be
// paid by either. What writes them is hand-payments.ts.
//
// Money given back can name the payment that it was of (T-NNN). Where that was
// one by card it is no money of the venue's own records, which never held it:
// it is in none of their sums, and counts with the card payment instead
// (card-payments.ts). Every sum of the records goes through ownMoney.
// ---------------------------------------------------------------------------

type PaymentRow = typeof payments.$inferSelect;

/** A payment as recorded, and the reversal that took it back, if one did. */
export interface Recorded {
  readonly row: PaymentRow;
  readonly direction: PaymentDirection;
  readonly takenBackBy: PaymentRow | null;
  /** The same money, written again in the same press that took this back, with the payment that it was of. */
  readonly anewAs: PaymentRow | null;
}

/** These proposals' records, the first let through first. */
export async function recordedPayments(db: Pick<Database, "select">, proposalIds: readonly string[]): Promise<readonly Recorded[]> {
  if (proposalIds.length === 0) return [];
  return inOrder(await db.select().from(payments)
    .where(inArray(payments.proposalId, [...proposalIds]))
    .orderBy(asc(payments.recordedAt), asc(payments.id)));
}

/**
 * The records of rows that come in the order they were let through. One that
 * was written again to say which payment it was stands where it was first
 * written down: whether a deposit was ever held whole goes by that order.
 */
export function inOrder(rows: readonly PaymentRow[]): readonly Recorded[] {
  const reversals = new Map(rows.flatMap((row) => (row.reversesId === null ? [] : [[row.reversesId, row] as const])));
  const named = new Map(rows.flatMap((row) => (row.returnsId ?? row.returnsCardId) === null ? [] : [[reversalKeyOf(row.idempotencyKey), row] as const]));
  const recorded = rows.flatMap((row): Recorded[] => {
    if (row.kind === "reversal") return [];
    const takenBackBy = reversals.get(row.id) ?? null;
    return [{ row, direction: row.kind, takenBackBy, anewAs: takenBackBy === null ? null : named.get(takenBackBy.idempotencyKey) ?? null }];
  });
  const again = new Set(recorded.flatMap(({ anewAs }) => anewAs?.id ?? []));
  return recorded.flatMap((one) => {
    if (again.has(one.row.id)) return [];
    return [one, ...recorded.filter(({ row }) => row.id === one.anewAs?.id)];
  });
}

/**
 * The key of the reversal that one press writes beside a record: worked out
 * from the press's own, which the record has. By it the two are known for one
 * press, and the same press sent again finds both.
 */
export function reversalKeyOf(key: string): string {
  const made = createHash("sha256").update(`takes back what ${key} writes anew`).digest("hex");
  return `${made.slice(0, 8)}-${made.slice(8, 12)}-8${made.slice(13, 16)}-8${made.slice(17, 20)}-${made.slice(20, 32)}`;
}

/** One record as the sums read it. */
export function movementOf({ row, direction, takenBackBy }: Recorded): PaymentMovement {
  return { direction, amountMinor: row.amountMinor, takenBack: takenBackBy !== null };
}

/** The records of money that the venue took itself, and what went back of that. */
export function ownMoney(records: readonly Recorded[]): readonly Recorded[] {
  return records.filter(({ row }) => row.returnsCardId === null);
}

/** The movements of that money set against one deposit request; or, for null, those set against none. */
export function movementsOf(records: readonly Recorded[], depositRequestId: string | null): readonly PaymentMovement[] {
  return ownMoney(records).filter(({ row }) => row.depositRequestId === depositRequestId).map(movementOf);
}
