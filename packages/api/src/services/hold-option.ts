import { and, asc, eq, gt, isNull, lt, ne, sql } from "drizzle-orm";
import { bookings } from "../db/schema.js";
import type { BookingDbConn, BookingMutationDeny } from "./booking-mutations.js";

// ---------------------------------------------------------------------------
// The option a new hold takes (T-1031). A room's holds for one time stand in
// order, and the client of each is told its place: "you are 1st option". The
// Diary suggests the next free place from what it has read, but another
// coordinator may take that place before Save is pressed, so the place is
// judged here, where the hold is written.
//
// Judged only when a hold is made (or interest is made provisional) with an
// option given. A change to a hold's option is not refused: two holds swap
// places one after the other, and for a moment both have the same one.
// ---------------------------------------------------------------------------

export const OPTION_TAKEN = "OPTION_TAKEN";

/** Makes the holds of one room wait for one another while they are written:
 *  two made at once cannot both read the place as free. Taken before any row
 *  of the transaction is locked, so it is never waited for with one in hand. */
export async function lockRoomOptions(conn: BookingDbConn, spaceId: string): Promise<void> {
  await conn.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`hold-options:${spaceId}`}, 0))`);
}

function ordinal(rank: number): string {
  const tens = rank % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[rank % 10] ?? "th";
  return `${String(rank)}${suffix}`;
}

/**
 * The refusal of an option another live hold already has for some of the same
 * time in the same room; null when it is free. A hold made joint shares its
 * place, which is what joint says. Call under lockRoomOptions.
 */
export async function optionTaken(
  conn: BookingDbConn,
  asked: {
    readonly spaceId: string;
    readonly startsAt: Date;
    readonly endsAt: Date;
    readonly rank: number;
    readonly jointFlag: boolean;
    /** The booking being made provisional itself. */
    readonly exceptId?: string;
  },
): Promise<BookingMutationDeny | null> {
  if (asked.jointFlag) return null;
  const standing = await conn
    .select({ title: bookings.title, rank: bookings.rank })
    .from(bookings)
    .where(and(
      eq(bookings.spaceId, asked.spaceId),
      eq(bookings.kind, "hold"),
      eq(bookings.status, "active"),
      isNull(bookings.deletedAt),
      lt(bookings.startsAt, asked.endsAt),
      gt(bookings.endsAt, asked.startsAt),
      ...(asked.exceptId === undefined ? [] : [ne(bookings.id, asked.exceptId)]),
    ))
    .orderBy(asc(bookings.startsAt), asc(bookings.id));
  const holder = standing.find((hold) => hold.rank === asked.rank);
  if (holder === undefined) return null;
  const next = Math.max(...standing.map((hold) => hold.rank ?? 0)) + 1;
  return {
    ok: false,
    status: 409,
    code: OPTION_TAKEN,
    error: `${holder.title} already has ${ordinal(asked.rank)} option for some or all of that time. The next free one is ${ordinal(next)}. Nothing was saved.`,
    details: { next },
  };
}
