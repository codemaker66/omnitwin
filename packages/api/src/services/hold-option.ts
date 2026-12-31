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
// Judged wherever a hold takes a place: when it is made, when interest is made
// provisional with an option given, when a cancelled hold is put back, and
// when a hold is moved or its option is changed (services/hold-ladder.ts).
// ---------------------------------------------------------------------------

export const OPTION_TAKEN = "OPTION_TAKEN";

/** Makes the holds of one room wait for one another while they are written:
 *  two made at once cannot both read the place as free. Taken before any row
 *  of the transaction is locked, so it is never waited for with one in hand. */
export async function lockRoomOptions(conn: BookingDbConn, spaceId: string): Promise<void> {
  await conn.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`hold-options:${spaceId}`}, 0))`);
}

export function ordinal(rank: number): string {
  const tens = rank % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[rank % 10] ?? "th";
  return `${String(rank)}${suffix}`;
}

/** The refusal of an option one of these holds, all of them crossing the time
 *  asked for, already has; null when it is free. `allowed` names the holds that
 *  are no reason to refuse. */
export function optionRefusal<Hold extends { readonly title: string; readonly rank: number | null }>(
  standing: readonly Hold[],
  rank: number,
  allowed: (hold: Hold) => boolean = () => false,
): BookingMutationDeny | null {
  const holder = standing.find((hold) => hold.rank === rank && !allowed(hold));
  if (holder === undefined) return null;
  const next = Math.max(...standing.map((hold) => hold.rank ?? 0)) + 1;
  return {
    ok: false,
    status: 409,
    code: OPTION_TAKEN,
    error: `${holder.title} already has ${ordinal(rank)} option for some or all of that time. The next free one is ${ordinal(next)}. Nothing was saved.`,
    details: { next },
  };
}

interface AskedPlace {
  readonly spaceId: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  /** The booking being made provisional itself. */
  readonly exceptId?: string;
}

async function standingOver(conn: BookingDbConn, asked: AskedPlace) {
  return conn
    .select({ title: bookings.title, rank: bookings.rank, jointFlag: bookings.jointFlag })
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
}

/**
 * The refusal of an option another live hold already has for some of the same
 * time in the same room; null when it is free. A hold made joint shares its
 * place, which is what joint says. Call under lockRoomOptions.
 */
export async function optionTaken(
  conn: BookingDbConn,
  asked: AskedPlace & { readonly rank: number; readonly jointFlag: boolean },
): Promise<BookingMutationDeny | null> {
  return asked.jointFlag ? null : optionRefusal(await standingOver(conn, asked), asked.rank);
}

/**
 * The place a called-off hold comes back to when nobody says which: the option
 * it had when that is free, without a joint mark nobody is left to share, or
 * still shared by joint holds as it was; else the next free one, on its own. The
 * ladder closed when it went, so the hold that was behind it may have its place
 * now. Call under lockRoomOptions.
 */
export async function placePutBack(
  conn: BookingDbConn,
  had: AskedPlace & { readonly rank: number; readonly jointFlag: boolean },
): Promise<{ readonly rank: number; readonly jointFlag: boolean }> {
  const standing = await standingOver(conn, had);
  const there = standing.filter((hold) => hold.rank === had.rank);
  if (there.length === 0 || (had.jointFlag && there.every((hold) => hold.jointFlag))) return { rank: had.rank, jointFlag: there.length > 0 };
  return { rank: Math.max(...standing.map((hold) => hold.rank ?? 0)) + 1, jointFlag: false };
}
