import { eq } from "drizzle-orm";
import { bookings } from "../db/schema.js";
import { QUIET_UNDO_MS } from "./booking-move-feed.js";
import type { BookingDbConn, BookingRow } from "./booking-mutations.js";
import type { ResequenceChange } from "./hold-hygiene.js";
import { cross } from "./hold-ladder.js";
import { jointlyPromoted, writeTakenBackNotices, type PromotionNotice, type PromotionNoticeRoles } from "./hold-promotion.js";

// ---------------------------------------------------------------------------
// A hold moved straight back: the Diary's Undo.
//
// A 1st option dropped on the wrong evening leaves its place to the hold
// behind it. Undo carries it back, and by then that place is somebody else's:
// judged like any other move it would be refused, and a slip of the hand would
// have cost its client the 1st option. So a quick move straight back puts the
// ladder as it stood. The hold has its option again, and its joint mark while
// one it shared with still stands there; where the mark that said so was
// another's and has ended meanwhile, it carries the mark itself. Those that had
// moved up go down again, and whoever was told "now 1st option" is told that it is over. Quick is what
// it is for the floor (QUIET_UNDO_MS).
//
// How the ladder stood is remembered here, in this process: no column holds
// it, and it is worth nothing two minutes later. It is never trusted alone.
// The hold and every other one it would put back are compared with their rows
// under the ladder's locks, and a place somebody has taken since is not given
// back. Where anything differs, or the API has started again, the move is
// judged like any other.
// ---------------------------------------------------------------------------

/** Where a hold stood, its option and its mark. No name: nothing said here
 *  outlives the row it was read from. */
type Stand = Pick<BookingRow, "id" | "spaceId" | "startsAt" | "endsAt" | "rank" | "jointFlag">;

interface HoldMove {
  readonly at: number;
  readonly from: Stand;
  readonly to: Stand;
  /** The holds whose option or mark changed because it went. */
  readonly changed: readonly { readonly was: Stand; readonly is: Stand }[];
  /** The holds that stood level with it, as they stood. */
  readonly beside: readonly Stand[];
  /** The holds it crossed where it arrived. */
  readonly joined: readonly Stand[];
}

let moves: readonly HoldMove[] = [];

const standOf = ({ id, spaceId, startsAt, endsAt, rank, jointFlag }: Stand): Stand => ({ id, spaceId, startsAt, endsAt, rank, jointFlag });

const samePlace = (a: Omit<Stand, "id" | "rank" | "jointFlag">, b: Omit<Stand, "id" | "rank" | "jointFlag">): boolean =>
  a.spaceId === b.spaceId && a.startsAt.getTime() === b.startsAt.getTime() && a.endsAt.getTime() === b.endsAt.getTime();

const sameStand = (a: Stand, b: Stand): boolean =>
  a.id === b.id && samePlace(a, b) && a.rank === b.rank && a.jointFlag === b.jointFlag;

const level = (a: Stand, b: Stand): boolean => a.spaceId === b.spaceId && a.rank !== null && a.rank === b.rank && cross(a, b);

/** Keeps how the ladders stood round a hold that has just moved. `before` and
 *  `after` are the other holds of the rooms it left and joined. */
export function rememberMove(move: {
  readonly from: BookingRow;
  readonly to: BookingRow;
  readonly before: readonly BookingRow[];
  readonly after: readonly BookingRow[];
}): void {
  const at = Date.now();
  const after = new Map(move.after.map((hold) => [hold.id, hold]));
  moves = [...moves.filter((kept) => kept.at > at - QUIET_UNDO_MS), {
    at,
    from: standOf(move.from),
    to: standOf(move.to),
    changed: move.before.flatMap((was) => {
      const is = after.get(was.id);
      return is === undefined || sameStand(was, is) ? [] : [{ was: standOf(was), is: standOf(is) }];
    }),
    beside: move.before.filter((hold) => level(hold, move.from)).map(standOf),
    joined: move.after.filter((hold) => hold.spaceId === move.to.spaceId && cross(hold, move.to)).map(standOf),
  }];
}

export interface HoldTakenBack {
  readonly rank: number | null;
  readonly jointFlag: boolean;
  /** The other holds of both rooms, with the options and marks they had. */
  readonly others: readonly BookingRow[];
  /** Those of them that go down again, from what to what, as the answer tells
   *  it. One that had no option number has none again, which it cannot say. */
  readonly changes: readonly ResequenceChange[];
  /** Where it had been put, everything is as it was when it came: nothing
   *  there closes up behind it. */
  readonly settled: boolean;
}

/**
 * What a quick move straight back gives back; null when this is another move,
 * when any of the holds it would put back has changed since, or when a place
 * it would give back has been taken. Call with the ladders locked.
 */
export function takenBack(
  hold: BookingRow,
  to: Omit<Stand, "id" | "rank" | "jointFlag">,
  holds: readonly BookingRow[],
): HoldTakenBack | null {
  const since = Date.now() - QUIET_UNDO_MS;
  const move = moves.filter((kept) => kept.at > since && sameStand(kept.to, hold) && samePlace(kept.from, to)).at(-1);
  if (move === undefined) return null;

  const standing = holds.filter((other) => other.id !== hold.id);
  if (!move.changed.every(({ is }) => standing.some((other) => sameStand(other, is)))) return null;

  const had = new Map(move.changed.map(({ was }) => [was.id, was]));
  const others = standing.map((other) => {
    const was = had.get(other.id);
    return was === undefined ? other : { ...other, rank: was.rank, jointFlag: was.jointFlag };
  });
  const beside = new Map(move.beside.map((then) => [then.id, then]));
  const back = [move.from, ...others.filter((other) => had.has(other.id))];
  const taken = others.some((other) => !had.has(other.id) && back.some((again) =>
    level(other, again) && !(again.id === hold.id && beside.has(other.id))));
  if (taken) return null;

  // Of holds that share a place only some are marked, so its going may have
  // changed nothing for the others, and none of the holds compared above says
  // whether they still share. Those that stand level with it are asked here.
  const partners = others.filter((other) => beside.has(other.id) && level(other, move.from));
  const markEnded = partners.some((other) => beside.get(other.id)?.jointFlag === true && !other.jointFlag);

  return {
    rank: move.from.rank,
    // A mark nobody shared yet is kept.
    jointFlag: beside.size === 0 ? move.from.jointFlag : partners.length > 0 && (move.from.jointFlag || markEnded),
    others,
    changes: move.changed.flatMap(({ was, is }) => was.rank === null || was.rank === is.rank ? [] : [{ id: was.id, fromRank: is.rank, toRank: was.rank }]),
    settled: standing.filter((other) => other.spaceId === hold.spaceId && cross(other, hold))
      .every((other) => move.joined.some((then) => sameStand(then, other))),
  };
}

/**
 * The holds that had moved up, written as they stood, and the owner of each
 * that is not 1st option any more told, in the transaction of the move back.
 * `hold` is the one moved back, as it is written.
 */
export async function giveBack(
  conn: BookingDbConn,
  input: {
    readonly hold: BookingRow;
    readonly back: HoldTakenBack;
    readonly before: readonly BookingRow[];
    readonly actorUserId: string;
    readonly roles: PromotionNoticeRoles;
  },
): Promise<readonly PromotionNotice[]> {
  const stood = new Map(input.before.map((hold) => [hold.id, hold]));
  for (const hold of input.back.others) {
    const was = stood.get(hold.id);
    if (was === undefined || sameStand(was, hold)) continue;
    await conn.update(bookings).set({ rank: hold.rank, jointFlag: hold.jointFlag, updatedAt: new Date() }).where(eq(bookings.id, hold.id));
  }
  const down = input.back.others.filter((hold) => hold.rank !== 1 && stood.get(hold.id)?.rank === 1);
  const joint = jointlyPromoted([...input.back.others.filter((hold) => hold.spaceId === input.hold.spaceId), input.hold]);
  return writeTakenBackNotices(conn, {
    venueId: input.hold.venueId,
    spaceId: input.hold.spaceId,
    actorUserId: input.actorUserId,
    roles: input.roles,
    back: input.hold,
    holds: down.map((hold) => ({
      id: hold.id, title: hold.title, ownerUserId: hold.ownerUserId, jointFlag: joint.has(hold.id), startsAt: hold.startsAt, endsAt: hold.endsAt, rank: hold.rank,
    })),
  });
}
