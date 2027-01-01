import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { planGuestCards, planGuests } from "../db/plan-schema.js";
import { configurations } from "../db/schema.js";
import type { Transaction } from "./plan-access.js";

// ---------------------------------------------------------------------------
// Taking guests away from a plan, whoever does it: the nightly pass on their
// day (services/plan-guest-retention.ts), the erasure of a person and the
// venue for a guest who asks (services/plan-guest-erasure.ts).
//
// Two things hold for all of them, and are here so that nobody can do one
// without the other. The plan's own row is held first and its record of guests
// after it, in the order a save takes them (services/plan-guests.ts), and in
// the order of the plans' ids where there are several. And the record's count
// of removals goes up by one, in the same transaction, for each plan in which
// anybody went: by it a device that was away is told, and does not put a name
// back. The revision and the time of the last change stay: nobody edited the
// guests, and a plan without a date must not keep its names longer because one
// of them was erased.
//
// What a plan keeps is its record: that there were guests, and which words
// somebody was shown before. It holds no name.
// ---------------------------------------------------------------------------

/** How many went, and never who. */
export interface GuestCounts { readonly seated: number; readonly waiting: number }
export const NOBODY_WENT: GuestCounts = { seated: 0, waiting: 0 };
export const wentIn = ({ seated, waiting }: GuestCounts): number => seated + waiting;

/** Holds these plans and then their records, and says which of the plans are there. */
export async function holdGuestsOf(tx: Transaction, planIds: readonly string[]): Promise<readonly { readonly id: string; readonly venueId: string; readonly deletedAt: Date | null }[]> {
  if (planIds.length === 0) return [];
  const plans = await tx.select({ id: configurations.id, venueId: configurations.venueId, deletedAt: configurations.deletedAt }).from(configurations)
    .where(inArray(configurations.id, [...planIds])).orderBy(asc(configurations.id)).for("no key update");
  await tx.select({ id: planGuests.configurationId }).from(planGuests)
    .where(inArray(planGuests.configurationId, [...planIds])).orderBy(asc(planGuests.configurationId)).for("update");
  return plans;
}

/** Takes guests away from one plan that the caller holds: those that `which` finds, or all of them. Returns how many went. Whoever calls this counts the removal. */
export async function takeGuests(tx: Transaction, planId: string, which?: SQL): Promise<GuestCounts> {
  const gone = await tx.delete(planGuestCards).where(and(eq(planGuestCards.configurationId, planId), which)).returning({ seated: planGuestCards.seated });
  const seated = gone.filter((guest) => guest.seated).length;
  return { seated, waiting: gone.length - seated };
}

/** Counts one removal for each of these plans, in which somebody or something of somebody was taken away. */
export async function countRemoval(tx: Transaction, planIds: readonly string[]): Promise<void> {
  if (planIds.length === 0) return;
  await tx.update(planGuests).set({ removals: sql`${planGuests.removals} + 1` }).where(inArray(planGuests.configurationId, [...planIds]));
}
